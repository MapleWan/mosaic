import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  ErrorCode,
  SocialLinkSchema,
  type ProfileDto,
  type PublicProfileDto,
  type SocialLinkDto,
  type UpdateProfileInput,
  type Viewer,
} from '@maple/shared';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { PostAccessService } from '../../common/visibility/post-access.service.js';
import { selectProvidedFields } from '../../common/patch/provided-fields.js';
import { SPACE_SUMMARY_SELECT, toSpaceDto } from '../spaces/space.mapper.js';
import type { Prisma } from '../../generated/prisma/client.js';

/** 资料接口共用的用户字段（不含 passwordHash / disabledAt 等敏感列） */
const PROFILE_SELECT = {
  username: true,
  displayName: true,
  bio: true,
  aboutMd: true,
  avatarImageId: true,
  socialLinks: true,
  defaultSpaceId: true,
  homeView: true,
  journalAutoOpen: true,
  defaultSpace: { select: { id: true, slug: true, name: true } },
} as const;

/** 公开主页不暴露默认空间与首页视图等私有偏好 */
const PUBLIC_PROFILE_SELECT = {
  username: true,
  displayName: true,
  bio: true,
  aboutMd: true,
  avatarImageId: true,
  socialLinks: true,
} as const;

type ProfileRecord = Prisma.UserGetPayload<{ select: typeof PROFILE_SELECT }>;

/**
 * 用户资料（站点用户侧，与管理员独立）。
 *
 * - GET / PATCH /profile：仅操作当前登录用户自己
 * - GET /users/:username：公开主页；被禁用的用户与不存在同样 404
 * - 头像必须引用自己 owner 的图片，防越权把他人图片挂到公开页
 */
@Injectable()
export class ProfileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly postAccess: PostAccessService,
  ) {}

  async get(viewer: Viewer): Promise<ProfileDto> {
    const user = await this.prisma.user.findUnique({
      where: { id: viewer.user!.id },
      select: PROFILE_SELECT,
    });
    if (!user) {
      throw this.userNotFound();
    }
    return this.toProfileDto(user);
  }

  async update(input: UpdateProfileInput, viewer: Viewer): Promise<ProfileDto> {
    // PATCH 语义：只写显式提供的字段，空串是「有意清空」而非「未提供」
    const patch = selectProvidedFields(input);
    // avatarImageId 是外键标量，只能用 UncheckedUpdateInput 直写
    const data: Prisma.UserUncheckedUpdateInput = {};
    if (patch.displayName !== undefined) data.displayName = patch.displayName;
    if (patch.bio !== undefined) data.bio = patch.bio;
    if (patch.aboutMd !== undefined) data.aboutMd = patch.aboutMd;
    if (patch.socialLinks !== undefined) {
      data.socialLinks = patch.socialLinks as unknown as Prisma.InputJsonValue;
    }
    if (patch.avatarImageId !== undefined) {
      await this.assertOwnImage(patch.avatarImageId, viewer);
      data.avatarImageId = patch.avatarImageId;
    }
    if (patch.defaultSpaceId !== undefined) {
      if (patch.defaultSpaceId === null) {
        // null 是「有意取消默认」，直接放行
        data.defaultSpaceId = null;
      } else {
        // 默认空间只能指向自己拥有的空间，防越权把他人空间设为默认
        const space = await this.prisma.space.findFirst({
          where: { id: patch.defaultSpaceId, ownerId: viewer.user!.id },
          select: { id: true },
        });
        if (!space) {
          throw new BadRequestException({
            statusCode: 400,
            code: ErrorCode.VALIDATION_ERROR,
            message: '默认空间必须是你自己拥有的空间',
          });
        }
        data.defaultSpaceId = space.id;
      }
    }
    if (patch.journalAutoOpen !== undefined) {
      data.journalAutoOpen = patch.journalAutoOpen;
    }
    if (patch.homeView !== undefined) {
      data.homeView = patch.homeView;
    }

    const user = await this.prisma.user.update({
      where: { id: viewer.user!.id },
      data,
      select: PROFILE_SELECT,
    });
    return this.toProfileDto(user);
  }

  /** 公开个人主页：只带该用户的公开空间，postCount 走公开口径 */
  async publicProfile(username: string, viewer: Viewer): Promise<PublicProfileDto> {
    const user = await this.prisma.user.findUnique({
      where: { username },
      select: { id: true, ...PUBLIC_PROFILE_SELECT, createdAt: true, disabledAt: true },
    });
    // 禁用用户对外等同于不存在
    if (!user || user.disabledAt) {
      throw this.userNotFound();
    }

    const spaces = await this.prisma.space.findMany({
      where: { ownerId: user.id, visibility: 'public' },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: SPACE_SUMMARY_SELECT,
    });
    const counts =
      spaces.length === 0
        ? []
        : await this.prisma.post.groupBy({
            by: ['spaceId'],
            where: {
              spaceId: { in: spaces.map((space) => space.id) },
              ...this.postAccess.publicWhere(),
            },
            _count: { _all: true },
          });
    const countBySpaceId = new Map(counts.map((row) => [row.spaceId, row._count._all]));

    return {
      username: user.username,
      displayName: user.displayName,
      bio: user.bio,
      aboutMd: user.aboutMd,
      avatarImageId: user.avatarImageId,
      socialLinks: parseSocialLinks(user.socialLinks),
      createdAt: user.createdAt.toISOString(),
      spaces: spaces.map((space) =>
        toSpaceDto(space, viewer, { postCount: countBySpaceId.get(space.id) ?? 0 }),
      ),
    };
  }

  private toProfileDto(user: ProfileRecord): ProfileDto {
    return {
      username: user.username,
      displayName: user.displayName,
      bio: user.bio,
      aboutMd: user.aboutMd,
      avatarImageId: user.avatarImageId,
      socialLinks: parseSocialLinks(user.socialLinks),
      defaultSpace: user.defaultSpace,
      homeView: user.homeView,
      journalAutoOpen: user.journalAutoOpen,
    };
  }

  /** null 表示取消头像，直接放行；非空必须是当前用户上传的图片 */
  private async assertOwnImage(avatarImageId: string | null, viewer: Viewer): Promise<void> {
    if (avatarImageId === null) {
      return;
    }
    const image = await this.prisma.image.findUnique({
      where: { id: avatarImageId },
      select: { id: true, ownerId: true },
    });
    if (!image || image.ownerId !== viewer.user!.id) {
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: '头像图片不存在或不属于当前用户',
      });
    }
  }

  private userNotFound(): NotFoundException {
    return new NotFoundException({
      statusCode: 404,
      code: ErrorCode.NOT_FOUND,
      message: '用户不存在',
    });
  }
}

/** social_links 是 jsonb，读出来先校验再用，脏数据降级为空数组 */
function parseSocialLinks(value: unknown): SocialLinkDto[] {
  const parsed = SocialLinkSchema.array().safeParse(value);
  return parsed.success ? parsed.data : [];
}

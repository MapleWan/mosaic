import { Body, Controller, Get, NotFoundException, Param, Patch, UseGuards } from '@nestjs/common';
import {
  ErrorCode,
  UpdateProfileInputSchema,
  UsernameSchema,
  type ProfileDto,
  type PublicProfileDto,
  type UpdateProfileInput,
  type Viewer,
} from '@maple/shared';
import { SessionGuard } from '../../common/auth/session.guard.js';
import { CurrentViewer } from '../../common/auth/current-viewer.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { ProfileService } from './profile.service.js';

/** 自己的资料：读写都锁定当前登录用户 */
@Controller('profile')
@UseGuards(SessionGuard)
export class ProfileController {
  constructor(private readonly profiles: ProfileService) {}

  @Get()
  me(@CurrentViewer() viewer: Viewer): Promise<ProfileDto> {
    return this.profiles.get(viewer);
  }

  /** PATCH 语义：只更新显式提供的字段 */
  @Patch()
  update(
    @Body(new ZodValidationPipe(UpdateProfileInputSchema)) input: UpdateProfileInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<ProfileDto> {
    return this.profiles.update(input, viewer);
  }
}

/** 公开个人主页（匿名可访问） */
@Controller('users')
export class PublicProfileController {
  constructor(private readonly profiles: ProfileService) {}

  @Get(':username')
  byUsername(
    @Param('username') username: string,
    @CurrentViewer() viewer: Viewer,
  ): Promise<PublicProfileDto> {
    const parsed = UsernameSchema.safeParse(username);
    if (!parsed.success) {
      // 格式不合法与不存在回同一句 404，不做存在性探测
      throw new NotFoundException({
        statusCode: 404,
        code: ErrorCode.NOT_FOUND,
        message: '用户不存在',
      });
    }
    return this.profiles.publicProfile(parsed.data, viewer);
  }
}

import { BadRequestException, Injectable } from '@nestjs/common';
import {
  ErrorCode,
  SocialLinkSchema,
  type AdminSiteSettingsDto,
  type AdminUpdateSiteSettingsInput,
  type SiteSettingsDto,
  type SitemapEntry,
  type SocialLinkDto,
  type UpdateSiteSettingsInput,
} from '@maple/shared';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { PostAccessService } from '../../common/visibility/post-access.service.js';
import { resolveAgentEnvDefaults } from '../../common/config/agent-defaults.js';
import type { AgentSiteLimits } from '../agents/runtime/budget.js';

/** site_settings 单行记录主键固定为 'site' */
const SITE_SETTING_ID = 'site';

export interface SiteSettingRow {
  siteTitle: string;
  siteDescription: string;
  aboutMd: string;
  avatarImageId: string | null;
  socialLinks: unknown;
  agentsEnabled: boolean;
  agentMaxSteps: number | null;
  agentWallClockMs: number | null;
  agentUserConcurrency: number | null;
  agentGlobalConcurrency: number | null;
  agentBusyRetryAfterSeconds: number | null;
  agentTokenBudgetCap: number | null;
  agentDailyTokenLimitCap: number | null;
}

export interface AboutDto {
  aboutMd: string;
  avatarImageId: string | null;
  socialLinks: SocialLinkDto[];
}

export type SiteProfileInput = UpdateSiteSettingsInput;

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly postAccess: PostAccessService,
  ) {}

  async getSettings(): Promise<SiteSettingsDto> {
    return this.toDto(await this.ensureRow());
  }

  /** 更新站点资料（含可选 aboutMd，与共享契约保持一致，不静默丢弃） */
  async updateSettings(input: SiteProfileInput): Promise<SiteSettingsDto> {
    const data: {
      siteTitle?: string;
      siteDescription?: string;
      aboutMd?: string;
      socialLinks?: SocialLinkDto[];
      avatarImageId?: string | null;
      agentsEnabled?: boolean;
    } = {};

    if (input.siteTitle !== undefined) data.siteTitle = input.siteTitle;
    if (input.siteDescription !== undefined) data.siteDescription = input.siteDescription;
    if (input.aboutMd !== undefined) data.aboutMd = input.aboutMd;
    if (input.socialLinks !== undefined) data.socialLinks = input.socialLinks;
    if (input.agentsEnabled !== undefined) data.agentsEnabled = input.agentsEnabled;
    if (input.avatarImageId !== undefined) {
      // 头像必须引用真实存在的图片：否则外键报错会变成不可读的 500
      await this.assertImageExists(input.avatarImageId);
      data.avatarImageId = input.avatarImageId;
    }

    const row =
      Object.keys(data).length === 0
        ? await this.ensureRow()
        : await this.prisma.siteSetting.update({
            where: { id: SITE_SETTING_ID },
            data,
            select: SELECT_ROW,
          });

    return this.toDto(row);
  }

  /**
   * 智能体站点总开关。给守卫用，因此只读：
   * 不能走 `getSettings()`，它会 `ensureRow()` upsert 一行——每个智能体请求都顺手写库不是守卫该做的事。
   * 缺行按关闭处理，与 `schema.prisma` 的默认值一致。
   */
  async isAgentsEnabled(): Promise<boolean> {
    const row = await this.prisma.siteSetting.findUnique({
      where: { id: SITE_SETTING_ID },
      select: { agentsEnabled: true },
    });
    return row?.agentsEnabled ?? false;
  }

  /**
   * 站点级智能体预算与闸门的生效值：DB 自定义 → AGENT_* 环境变量 → AGENT_LIMITS 默认。
   *
   * 同样只读不 ensureRow：每次 run 开跑前都会被查，缺行时全量回落 env 默认即可。
   * tokenBudgetCap / dailyTokenLimitCap 的语义是天花板：用户未设置时的默认 + 可自定义值的上限。
   */
  async getAgentRuntimeLimits(): Promise<AgentSiteLimits> {
    const row = await this.prisma.siteSetting.findUnique({
      where: { id: SITE_SETTING_ID },
      select: AGENT_LIMITS_SELECT,
    });
    return this.mergeAgentLimits(row);
  }

  /** 后台读取：公开字段 + 自定义原值 + 当前生效值（供 placeholder） */
  async getAdminSettings(): Promise<AdminSiteSettingsDto> {
    const row = await this.ensureRow();
    return {
      ...this.toDto(row),
      agentLimits: {
        maxSteps: row.agentMaxSteps,
        wallClockMs: row.agentWallClockMs,
        userConcurrency: row.agentUserConcurrency,
        globalConcurrency: row.agentGlobalConcurrency,
        busyRetryAfterSeconds: row.agentBusyRetryAfterSeconds,
        tokenBudgetCap: row.agentTokenBudgetCap,
        dailyTokenLimitCap: row.agentDailyTokenLimitCap,
      },
      agentDefaults: this.mergeAgentLimits(row),
    };
  }

  /** 后台更新：基础字段沿用公开口径，agentLimits 按键增量写（undefined 跳过，null 清除自定义） */
  async updateAdminSettings(input: AdminUpdateSiteSettingsInput): Promise<AdminSiteSettingsDto> {
    if (input.agentLimits !== undefined) {
      const limits = input.agentLimits;
      // 先就地校验区间：zod 已保证 min/max，这里只补「0 个字段也没关系」的空补丁语义
      const data: Record<string, number | null> = {};
      if (limits.maxSteps !== undefined) data.agentMaxSteps = limits.maxSteps;
      if (limits.wallClockMs !== undefined) data.agentWallClockMs = limits.wallClockMs;
      if (limits.userConcurrency !== undefined) data.agentUserConcurrency = limits.userConcurrency;
      if (limits.globalConcurrency !== undefined) data.agentGlobalConcurrency = limits.globalConcurrency;
      if (limits.busyRetryAfterSeconds !== undefined) {
        data.agentBusyRetryAfterSeconds = limits.busyRetryAfterSeconds;
      }
      if (limits.tokenBudgetCap !== undefined) data.agentTokenBudgetCap = limits.tokenBudgetCap;
      if (limits.dailyTokenLimitCap !== undefined) data.agentDailyTokenLimitCap = limits.dailyTokenLimitCap;
      if (Object.keys(data).length > 0) {
        await this.prisma.siteSetting.upsert({
          where: { id: SITE_SETTING_ID },
          update: data,
          create: { id: SITE_SETTING_ID, ...data },
        });
      }
    }
    // 基础字段交给公开口径的 updateSettings 写，写完后统一从库里重组 DTO
    const rest: UpdateSiteSettingsInput = { ...input };
    delete (rest as { agentLimits?: unknown }).agentLimits;
    if (Object.keys(rest).length > 0) {
      await this.updateSettings(rest);
    }
    return this.getAdminSettings();
  }

  async getAbout(): Promise<AboutDto> {
    const row = await this.ensureRow();
    return {
      aboutMd: row.aboutMd,
      avatarImageId: row.avatarImageId,
      socialLinks: parseSocialLinks(row.socialLinks),
    };
  }

  async updateAbout(aboutMd: string): Promise<AboutDto> {
    const row = await this.prisma.siteSetting.upsert({
      where: { id: SITE_SETTING_ID },
      update: { aboutMd },
      create: { id: SITE_SETTING_ID, aboutMd },
      select: SELECT_ROW,
    });

    return {
      aboutMd: row.aboutMd,
      avatarImageId: row.avatarImageId,
      socialLinks: parseSocialLinks(row.socialLinks),
    };
  }

  /** sitemap 只含公开空间里的公开已发布文章，过滤条件必须走 PostAccessService */
  async getSitemap(): Promise<SitemapEntry[]> {
    const posts = await this.prisma.post.findMany({
      where: this.postAccess.publicWhere(),
      select: {
        slug: true,
        updatedAt: true,
        space: { select: { slug: true } },
      },
      orderBy: { updatedAt: 'desc' },
    });

    return posts.map((post) => ({
      url: `/${post.space.slug}/posts/${post.slug}`,
      lastModified: post.updatedAt.toISOString(),
    }));
  }

  /** 首次访问时补一行默认设置，保证 GET 永远有结果 */
  private async ensureRow(): Promise<SiteSettingRow> {
    return this.prisma.siteSetting.upsert({
      where: { id: SITE_SETTING_ID },
      update: {},
      create: { id: SITE_SETTING_ID },
      select: SELECT_ROW,
    });
  }

  /** 头像引用校验：null 表示取消头像，直接放行 */
  private async assertImageExists(avatarImageId: string | null): Promise<void> {
    if (avatarImageId === null) {
      return;
    }
    const image = await this.prisma.image.findUnique({
      where: { id: avatarImageId },
      select: { id: true },
    });
    if (!image) {
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: '头像图片不存在',
      });
    }
  }

  /** DB 原值 → env 引导值 → AGENT_LIMITS 默认，逐字段兜底 */
  private mergeAgentLimits(row: {
    agentMaxSteps: number | null;
    agentWallClockMs: number | null;
    agentUserConcurrency: number | null;
    agentGlobalConcurrency: number | null;
    agentBusyRetryAfterSeconds: number | null;
    agentTokenBudgetCap: number | null;
    agentDailyTokenLimitCap: number | null;
  } | null): AgentSiteLimits {
    const env = resolveAgentEnvDefaults();
    return {
      maxSteps: row?.agentMaxSteps ?? env.maxSteps,
      wallClockMs: row?.agentWallClockMs ?? env.wallClockMs,
      userConcurrency: row?.agentUserConcurrency ?? env.userConcurrency,
      globalConcurrency: row?.agentGlobalConcurrency ?? env.globalConcurrency,
      busyRetryAfterSeconds: row?.agentBusyRetryAfterSeconds ?? env.busyRetryAfterSeconds,
      tokenBudgetCap: row?.agentTokenBudgetCap ?? env.tokenBudgetCap,
      dailyTokenLimitCap: row?.agentDailyTokenLimitCap ?? env.dailyTokenLimitCap,
    };
  }

  private toDto(row: SiteSettingRow): SiteSettingsDto {
    return {
      siteTitle: row.siteTitle,
      siteDescription: row.siteDescription,
      aboutMd: row.aboutMd,
      avatarImageId: row.avatarImageId,
      socialLinks: parseSocialLinks(row.socialLinks),
      agentsEnabled: row.agentsEnabled,
    };
  }
}

const SELECT_ROW = {
  siteTitle: true,
  siteDescription: true,
  aboutMd: true,
  avatarImageId: true,
  socialLinks: true,
  agentsEnabled: true,
  agentMaxSteps: true,
  agentWallClockMs: true,
  agentUserConcurrency: true,
  agentGlobalConcurrency: true,
  agentBusyRetryAfterSeconds: true,
  agentTokenBudgetCap: true,
  agentDailyTokenLimitCap: true,
} as const;

/** 预算/闸门字段的独立 select：守卫与 run 热路径不需要拉 aboutMd 这种大字段 */
const AGENT_LIMITS_SELECT = {
  agentMaxSteps: true,
  agentWallClockMs: true,
  agentUserConcurrency: true,
  agentGlobalConcurrency: true,
  agentBusyRetryAfterSeconds: true,
  agentTokenBudgetCap: true,
  agentDailyTokenLimitCap: true,
} as const;

/** social_links 是 jsonb，读出来先校验再用，脏数据降级为空数组 */
function parseSocialLinks(value: unknown): SocialLinkDto[] {
  const parsed = SocialLinkSchema.array().safeParse(value);
  return parsed.success ? parsed.data : [];
}

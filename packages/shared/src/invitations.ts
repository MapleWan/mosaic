import { z } from 'zod';
import { DateTimeStringSchema, SlugSchema, ViewerSchema } from './common.js';

/**
 * 用户名规则（邀请注册与个人资料共用）：
 * 3–32 位，小写字母 / 数字 / 中间单连字符；与登录时的 trim + lowercase 口径配套。
 */
export const USERNAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const UsernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(32)
  .regex(USERNAME_RE, '仅允许小写字母、数字与连字符，长度 3–32');

/** 邀请状态（服务端按时间 / usedAt / revokedAt 计算，方便前端直接展示） */
export const InvitationStatusSchema = z.enum(['pending', 'used', 'revoked', 'expired']);
export type InvitationStatus = z.infer<typeof InvitationStatusSchema>;

/** 邀请链接 DTO；明文 token 只在创建响应里出现一次，列表不再返回 */
export const InvitationDtoSchema = z.object({
  id: z.string(),
  token: z.string().optional(),
  expiresAt: DateTimeStringSchema,
  createdAt: DateTimeStringSchema,
  usedAt: DateTimeStringSchema.nullable().optional(),
  usedByUsername: z.string().optional(),
  revokedAt: DateTimeStringSchema.nullable().optional(),
  status: InvitationStatusSchema,
});
export type InvitationDto = z.infer<typeof InvitationDtoSchema>;

/** 创建邀请：有效期天数，默认 7 天 */
export const CreateInvitationInputSchema = z.object({
  expiresInDays: z.number().int().min(1).max(30).default(7),
});
export type CreateInvitationInput = z.infer<typeof CreateInvitationInputSchema>;

/** 接受邀请公开校验结果 */
export const InviteInfoDtoSchema = z.object({
  valid: z.boolean(),
  expiresAt: DateTimeStringSchema.optional(),
});
export type InviteInfoDto = z.infer<typeof InviteInfoDtoSchema>;

/**
 * 接受邀请：设置用户名与密码，注册即登录。
 * 密码下限与改密一致（8 位）；用户名占用返回 409。
 */
export const AcceptInviteInputSchema = z.object({
  username: UsernameSchema,
  password: z.string().min(8).max(200),
});
export type AcceptInviteInput = z.infer<typeof AcceptInviteInputSchema>;

/** 接受邀请成功：返回自动登录后的 viewer 与服务端为其创建的默认空间 slug */
export const AcceptInviteResultDtoSchema = z.object({
  viewer: ViewerSchema,
  spaceSlug: SlugSchema,
});
export type AcceptInviteResultDto = z.infer<typeof AcceptInviteResultDtoSchema>;

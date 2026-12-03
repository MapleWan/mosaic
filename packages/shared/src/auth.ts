import { z } from 'zod';
import { ViewerSchema } from './common.js';

/** 登录请求体：站点用户由邀请注册，无自助注册入口 */
export const LoginInputSchema = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(200),
});
export type LoginInput = z.infer<typeof LoginInputSchema>;

/** 当前访问者信息（GET /auth/me 响应） */
export const ViewerDtoSchema = ViewerSchema;
export type ViewerDto = z.infer<typeof ViewerDtoSchema>;

/** 修改密码：新密码至少 8 位 */
export const ChangePasswordInputSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(8).max(200),
});
export type ChangePasswordInput = z.infer<typeof ChangePasswordInputSchema>;

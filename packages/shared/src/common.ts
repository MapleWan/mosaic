import { z } from 'zod';

/** 可见性：public 对所有访客可见，private 仅空间 owner 可见（分享链接是独立通道，不改变可见性） */
export const VisibilitySchema = z.enum(['public', 'private']);
export type Visibility = z.infer<typeof VisibilitySchema>;

/** 文章发布状态：draft 仅空间 owner 可见 */
export const PostStatusSchema = z.enum(['draft', 'published']);
export type PostStatus = z.infer<typeof PostStatusSchema>;

/** 统一错误码，与 HTTP 状态码一并返回 */
export const ErrorCodeSchema = z.enum([
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'RATE_LIMITED',
  'SHARE_LOCKED',
  'SHARE_EXPIRED',
  /** 请求体超过上限（413）：与 body parser / 导入尺寸校验共用 */
  'PAYLOAD_TOO_LARGE',
  /** 服务端未配置 LLM 配置加密密钥（503）：无法保存用户提交的 API Key */
  'LLM_SECRET_UNAVAILABLE',
  /** 拉取供应商模型列表失败（502）：上游超时 / 报错 / 返回格式不符合 OpenAI 规范 */
  'LLM_UPSTREAM_ERROR',
  /** 智能体总开关关闭（404）：端点不可用，前端入口同样隐藏 */
  'AGENT_DISABLED',
  /** 智能体运行预算触顶（429）：步数 / token / 墙钟 / 日配额任一上限被撞到 */
  'AGENT_BUDGET_EXCEEDED',
  /** 智能体并发已满（429，带 Retry-After）：排队不如让用户稍后再发 */
  'AGENT_BUSY',
  /** 没有可用的聊天模型配置（503）：引导用户先去 AI 模型设置里配一个 */
  'AGENT_MODEL_UNAVAILABLE',
  /** 会话里还有待确认的写操作（409）：必须先批准或拒绝才能继续提问 */
  'AGENT_PROPOSAL_PENDING',
  /** 资产内容包含密钥凭据（400）：捕获入口拒收，防止 PAT / API Key 落库 */
  'ASSET_SECRET_DETECTED',
  /** 重复记忆（200 语义提示 / 409）：已合并到现有条目，返回目标 id */
  'ASSET_DUPLICATE',
  /** 未预期异常（500）；仅兜底用，业务错误必须给出更精确的 code */
  'INTERNAL_ERROR',
]);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;
/** 常量形式，便于 `ErrorCode.NOT_FOUND` 直接使用 */
export const ErrorCode = ErrorCodeSchema.enum;

/** 统一错误响应体 */
export const ApiErrorSchema = z.object({
  statusCode: z.number().int(),
  code: ErrorCodeSchema,
  message: z.string(),
  details: z.unknown().optional(),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;

/** 小写字母 / 数字 / 单连字符的 slug（不允许首尾或连续连字符） */
export const SlugSchema = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, '仅允许小写字母、数字与连字符');
export type Slug = z.infer<typeof SlugSchema>;

/** ISO 8601 时间字符串 */
export const DateTimeStringSchema = z.string().min(1);

/**
 * 分页查询参数：page 从 1 开始（上限 1000，避免深 OFFSET 拖垮数据库），
 * pageSize 默认 12、上限 50
 */
export const PaginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(12),
});
export type PaginationQuery = z.infer<typeof PaginationQuerySchema>;

/** 分页响应结构 */
export type Paginated<T> = {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

/** 由条目 schema 构造分页响应 schema */
export function paginatedSchema<T extends z.ZodType>(item: T) {
  return z.object({
    items: z.array(item),
    page: z.number().int(),
    pageSize: z.number().int(),
    total: z.number().int(),
    totalPages: z.number().int(),
  });
}

/**
 * 当前访问者身份：匿名 / 站点用户（邀请注册，各自拥有空间）。
 * canEdit = 已登录，可在自己拥有的空间写作；对他人内容的权限由各 API 按归属校验。
 */
export const ViewerUserSchema = z.object({
  id: z.string(),
  username: z.string(),
  /** 展示名：未设置时前端回退 username */
  displayName: z.string().optional(),
  /** 头像图片 id：顶栏等处以 imageUrl(id) 渲染，未设置时前端回退首字母 */
  avatarImageId: z.string().nullable().optional(),
  /** 默认空间 id：顶栏空间菜单据此标注「默认」 */
  defaultSpaceId: z.string().nullable().optional(),
  /**
   * 管理员重置密码后为 true：用户拿到的是临时密码，
   * 前端弹出不可关闭的改密弹窗，改完才关闭。
   */
  mustChangePassword: z.boolean().optional(),
});
export type ViewerUserDto = z.infer<typeof ViewerUserSchema>;

export const ViewerSchema = z.object({
  authenticated: z.boolean(),
  user: ViewerUserSchema.optional(),
  canEdit: z.boolean(),
});
export type Viewer = z.infer<typeof ViewerSchema>;

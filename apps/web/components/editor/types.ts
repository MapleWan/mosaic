/**
 * 写作页内部共享类型（client 组件之间传递，不进入 RSC 边界）。
 */
import type { AiCoverResultDto, AiMetadataResultDto, SummarizePostResultDto, Visibility } from "@maple/shared";

export type EditorMode = "create" | "edit";

export type EditorStatus = "draft" | "published";

/**
 * 写作页里的空间信息。
 *
 * 除了当前所在空间，写作页还会拿到自己的全部空间列表（spaces），
 * 用来支持「切换保存空间」：新建时决定落到哪个空间，编辑时等于把文章迁移过去。
 */
export type EditorSpace = {
  id: string;
  slug: string;
  name: string;
  visibility: Visibility;
};

export type CoverRef = {
  id: string;
  /** 预览地址（/api/images/{id}） */
  url: string;
};

/** 元信息面板的可编辑状态（全部受控） */
export type EditorMeta = {
  title: string;
  slug: string;
  summary: string;
  tagNames: string[];
  seriesId: string | null;
  /** 表单用字符串保存，提交时转 number | null */
  seriesOrder: string;
  visibility: Visibility;
  cover: CoverRef | null;
};

export type SavePhase = "idle" | "dirty" | "saving" | "saved" | "error" | "conflict";

/**
 * 脏在哪：正文会自动保存，设置（标题 / 摘要 / 别名 / 标签等）必须手动保存。
 * 两者都脏时用 both，提示语要区分开，避免用户以为改了标题也会自动落库。
 */
export type SaveDirtyKind = "content" | "settings" | "both";

export type SaveState = {
  phase: SavePhase;
  /** 服务端返回的 updatedAt（已保存时的基准） */
  savedAt?: string | null;
  /** 失败 / 冲突说明 */
  message?: string | null;
  /** error 阶段：失败是否值得继续重试（网络 / 5xx 为 true，401/403/413/422 为 false） */
  retryable?: boolean;
  /** error 阶段：已经连续重试的轮数（指数退避用，展示“第 n 次重试”） */
  attempts?: number;
  /** dirty 阶段：脏的是正文还是设置 */
  dirtyKind?: SaveDirtyKind;
};

/** 服务端文章快照（编辑页首屏 + 冲突重载） */
export type EditorPostSnapshot = {
  id: string;
  slug: string;
  status: EditorStatus;
  visibility: Visibility;
  title: string;
  summary: string;
  contentMd: string;
  tagNames: string[];
  seriesId: string | null;
  seriesOrder: number | null;
  coverImageId: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

/** 编辑器对外 API（MilkdownEditor 通过 onReady 交出） */
export type FormatAction = "heading" | "bold" | "italic" | "code" | "quote" | "list" | "table" | "strike" | "link";

export type EditorApi = {
  format: (action: FormatAction) => void;
  getMarkdown: () => string;
  setMarkdown: (markdown: string, resetHistory?: boolean) => void;
  history: (redo: boolean) => void;
  insertImages: (files: File[]) => Promise<number>;
  focus: () => void;
};

export type FieldErrors = Record<string, string>;

/**
 * AI 摘要建议卡的本地状态。放在 editor-host 里，MetaPanel 只消费：
 * 建议卡与表单的时序耦合（采纳 → 写 meta.summary → 等待用户手动保存），
 * 抽屉关闭后仍需保留未采纳的建议。
 */
export type AiSummaryState =
  | { phase: "idle" }
  | { phase: "loading" }
  | { phase: "ready"; candidate: string; model: SummarizePostResultDto["model"] }
  | { phase: "error"; message: string };

/**
 * AI 封面建议卡的本地状态，与 AiSummaryState 同构（同样提升到 editor-host）。
 *
 * ready 里的 image 已转存图片库：采纳只是写 meta.cover，不产生新请求；
 * 忽略也不会删图，用户可在图片库里自行清理未采纳的生成结果。
 */
export type AiCoverState =
  | { phase: "idle" }
  | { phase: "loading" }
  | { phase: "ready"; image: AiCoverResultDto["image"]; model: AiCoverResultDto["model"] }
  | { phase: "error"; message: string };

/**
 * AI 别名 / 标签候选。
 *
 * 一次请求同时产出别名与标签两个建议，所以这两个字段总是一起出现、一起更新。
 */
export type AiMetadataCandidate = {
  slug: string;
  tags: string[];
  model: AiMetadataResultDto["model"];
};

/**
 * AI 别名 / 标签建议的本地状态。
 *
 * 与 AiSummaryState 同构，但拆成「结果」与「状态」两部分：
 * 候选结果与请求状态分开后，「换一个」重新生成时上一版建议仍能留在面板里，
 * 不会在转圈的那一瞬间整张卡消失。
 *
 * 采纳动作经由
 * editor-host 写回 meta，不能在面板内部自己改。
 */
export type AiMetadataState = {
  /** 最近一次拿到的候选；还没生成过时为 null */
  result: AiMetadataCandidate | null;
  /** 当前请求状态 */
  phase: "idle" | "loading" | "ready" | "error";
  /** 本次请求从哪个入口发起（别名 / 标签），决定 loading 与错误提示显示在哪个字段旁 */
  origin: "slug" | "tags";
  /** phase === "error" 时的提示文案 */
  message?: string;
};

/**
 * 浏览器侧的 URL 别名候选生成。
 *
 * 背景：元信息面板的文案承诺「留空按标题自动生成」，但服务端 `SlugSchema`
 * 是 `min(1)`，空串会被 422 拒绝，所以「把空串发给服务端让它生成」这条路不通；
 * 只能在提交前本地把标题折成一个合法 slug 写回输入框。
 *
 * 能力边界：浏览器侧没有拼音库（pinyin-pro 只在 API 端，前端不新增依赖），
 * 因此：
 * - 拉丁字母 / 数字 / 连字符 → 正常折叠（去音标、小写、连续非字母数字变 -）；
 * - 纯中文 / emoji 标题 → 返回 null，由调用方决定交给服务端（新建）
 *   或沿用当前别名（编辑）。这条差异必须如实写进 hint 文案，不能继续承诺
 *   「中文转拼音」。
 */

/** 与服务端 SlugSchema 的 max(120) 对齐 */
export const SLUG_MAX_LENGTH = 120;

/**
 * 把标题折成本地 slug 候选。
 * @returns 合法的 slug（匹配 /^[a-z0-9]+(?:-[a-z0-9]+)*$/），无法生成时返回 null
 */
export function slugCandidateFromTitle(title: string): string | null {
  const folded = title
    .normalize("NFKD")
    // 去掉组合音标（café → cafe）
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    // 非 ASCII 字母数字一律当分隔符：中文 / emoji 在这里被抹掉
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .replace(/-+$/, "");

  const truncated = folded
    .slice(0, SLUG_MAX_LENGTH)
    // 截断可能刚好落在分隔符上
    .replace(/-+$/, "");

  return truncated.length > 0 ? truncated : null;
}

/** 输入框里的值是否已经是合法 slug（用于保存前判断能否原样提交） */
export function isValidSlug(value: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) && value.length <= SLUG_MAX_LENGTH;
}

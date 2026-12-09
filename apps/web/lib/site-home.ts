/**
 * 站点主页（社区 feed）的显式入口。
 *
 * 根路径 `/` 会按个人资料里的「首页默认打开的页面」重定向到默认空间或每日记录，
 * 因此凡是语义上必须回到社区 feed 的链接（顶栏「站点主页」、文章页「返回站点主页」等）
 * 都要带上 `?view=site` 绕开这次重定向，否则这些入口会被弹回用户自己的空间。
 */
export const SITE_HOME_HREF = "/?view=site";

/** 读取 `view` 查询参数：只有显式 `site` 才跳过首页偏好重定向 */
export function isSiteHomeView(value: string | string[] | undefined): boolean {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw === "site";
}

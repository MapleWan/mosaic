/**
 * 退出登录的浏览器端实现（桌面账户菜单与移动端导航共用）。
 *
 * 两个必须成立的语义：
 * 1. 先 `ensureCsrfToken()`：服务端 logout 受全局 CsrfGuard 保护（双提交 Cookie），
 *    RSC 渲染时 Set-Cookie 不会回写浏览器，直接 POST 会 403；
 * 2. 失败必须让调用方看见（toast + 不跳转），不能 `catch {}` 后照样 refresh，
 *    否则会出现「看起来已退出、实际会话还在」的半开状态。
 */
import { api, ensureCsrfToken, toErrorMessage } from "./client";

export type SignOutResult = { ok: true } | { ok: false; message: string };

/** 退出登录：成功返回 ok，失败返回可展示的文案（调用方负责不跳转） */
export async function signOut(): Promise<SignOutResult> {
  try {
    await ensureCsrfToken();
    await api.post("/auth/logout");
    return { ok: true };
  } catch (error) {
    return { ok: false, message: toErrorMessage(error, "退出登录失败，请稍后重试") };
  }
}

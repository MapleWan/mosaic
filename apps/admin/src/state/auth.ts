/**
 * 管理员会话状态（模块级单例，Vue 响应式）。
 * - 路由守卫在首次导航时加载 /admin/auth/me；
 * - 登录成功 / 登出后由调用方更新 `state.viewer`。
 */
import { reactive } from 'vue';
import { authApi, type ApiError } from '../api/client';
import type { AdminViewerDto } from '@maple/shared';

export const authState = reactive<{
  /** null = 尚未加载；undefined 不会出现在 JSON 反序列化结果里，用 loaded 标记更稳 */
  viewer: AdminViewerDto | null;
  loaded: boolean;
  error: string | null;
}>({
  viewer: null,
  loaded: false,
  error: null,
});

export function isAdminLoggedIn(): boolean {
  return authState.viewer?.authenticated === true;
}

/** 拉取当前管理员身份；API 不可达时记录错误但不跳转（避免 dev 环境闪断踢出） */
export async function loadViewer(): Promise<void> {
  try {
    authState.viewer = await authApi.me();
    authState.error = null;
  } catch (err) {
    authState.error = (err as ApiError).message ?? '无法连接管理 API';
  } finally {
    authState.loaded = true;
  }
}

export async function logout(): Promise<void> {
  try {
    await authApi.logout();
  } finally {
    authState.viewer = { authenticated: false };
  }
}

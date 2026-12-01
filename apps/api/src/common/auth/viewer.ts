import type { Viewer } from '@maple/shared';

/** 匿名访问者：复用同一不可变对象，避免每个请求分配新对象 */
export const ANONYMOUS_VIEWER: Viewer = Object.freeze({ authenticated: false, canEdit: false });

/** 站长访问者（单账号，登录即拥有编辑权） */
export function authenticatedViewer(user: { id: string; username: string }): Viewer {
  return {
    authenticated: true,
    user: { id: user.id, username: user.username },
    canEdit: true,
  };
}

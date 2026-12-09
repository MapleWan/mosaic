import type { Viewer } from '@maple/shared';

/** 匿名访问者：复用同一不可变对象，避免每个请求分配新对象 */
export const ANONYMOUS_VIEWER: Viewer = Object.freeze({ authenticated: false, canEdit: false });

/** 站点用户访问者：登录即可在自己的空间写作（canEdit），对他人内容的权限按归属校验 */
export function authenticatedViewer(user: {
  id: string;
  username: string;
  displayName?: string;
  avatarImageId?: string | null;
  defaultSpaceId?: string | null;
  mustChangePassword?: boolean;
}): Viewer {
  return {
    authenticated: true,
    user: {
      id: user.id,
      username: user.username,
      ...(user.displayName ? { displayName: user.displayName } : {}),
      ...(user.avatarImageId ? { avatarImageId: user.avatarImageId } : {}),
      ...(user.defaultSpaceId ? { defaultSpaceId: user.defaultSpaceId } : {}),
      ...(user.mustChangePassword ? { mustChangePassword: true } : {}),
    },
    canEdit: true,
  };
}

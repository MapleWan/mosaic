/**
 * 分享正文里的图片地址重写（纯函数，便于单测）。
 *
 * 私密文章的图片只能经分享通道读取：`/api/images/{id}` 在匿名视角一律 404。
 * 因此 `GET /share/:token/post` 返回前必须把正文中的图片地址重写为
 * `/api/share/{token}/images/{id}`（服务端完成，前端无需感知）。
 */
const IMAGE_PATH_PATTERN = /\/api\/images\/([A-Za-z0-9_-]+)/g;

export function rewriteShareImageUrls(contentMd: string, token: string): string {
  if (!contentMd.includes('/api/images/')) {
    return contentMd;
  }

  return contentMd.replace(
    IMAGE_PATH_PATTERN,
    (_match, imageId: string) => `/api/share/${token}/images/${imageId}`,
  );
}

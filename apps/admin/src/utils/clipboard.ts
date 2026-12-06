/**
 * 剪贴板写入：兼容非安全上下文（http 域名 / 局域网 IP）。
 *
 * 浏览器只在安全上下文（https 或 localhost）暴露 `navigator.clipboard`，
 * 用 http 直接访问后台时该属性为 undefined，调用会抛 TypeError ——
 * 表现为「点了复制没反应」。这里先走 Clipboard API，失败再降级为
 * 隐藏 textarea + `document.execCommand('copy')`。
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // 权限被拒 / 文档失焦，继续走 execCommand 兜底
    }
  }

  return legacyCopy(text);
}

/** 老式复制：临时 textarea + execCommand，返回是否成功。 */
function legacyCopy(text: string): boolean {
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  // 固定定位避免页面滚动，透明避免闪烁
  textarea.style.position = 'fixed';
  textarea.style.top = '0';
  textarea.style.left = '0';
  textarea.style.opacity = '0';
  textarea.style.pointerEvents = 'none';

  document.body.appendChild(textarea);
  textarea.select();

  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }

  document.body.removeChild(textarea);
  return copied;
}

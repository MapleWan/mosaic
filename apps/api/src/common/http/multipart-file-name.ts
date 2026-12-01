import type { UploadedFileLike } from './uploaded-file.js';

/**
 * busboy（multer 底层解析器）默认按 latin1 解码 multipart 文件名，
 * 中文等多字节文件名会变成「ãå²é£…」这类 mojibake 落库。
 * 这里把 latin1 字节流重新按 UTF-8 解码还原：
 * 仅当字符串只含 latin1 范围字符、且字节流是合法 UTF-8 时才还原，
 * 纯 ASCII 文件名与本来就正确的文件名原样通过，不会误伤。
 */
export function decodeMultipartFileName(name: string): string {
  if (!/[\u0080-\u00ff]/.test(name) || /[^\u0000-\u00ff]/.test(name)) {
    return name;
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(name, 'latin1'));
  } catch {
    return name;
  }
}

/** 上传入口统一还原文件名，让下游校验、日志与落库都拿到真实名字 */
export function decodeUploadedFileNames(files: UploadedFileLike[]): UploadedFileLike[] {
  return files.map((file) => ({
    ...file,
    originalname: decodeMultipartFileName(file.originalname),
  }));
}
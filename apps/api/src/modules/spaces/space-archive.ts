import { createHash } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { MAX_POST_CONTENT_LENGTH, SlugSchema } from '@maple/shared';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { z } from 'zod';
import { MAX_FILE_BYTES } from '../images/images.service.js';

export const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;
const MAX_ENTRIES = 5000;
const manifest = 'mosaic.json';
const imagePath = /^images\/[a-zA-Z0-9_-]+\.(jpg|png|gif|webp|avif)$/;
const markdownPath = /^[^/\\\x00-\x1f]+\.md$/;

const metadata = z.object({
  title: z.string().max(200),
  slug: SlugSchema,
  summary: z.string().max(500),
  tags: z.array(z.string().max(100)).max(100),
  series: z.string().max(200).nullable(),
  seriesOrder: z.int32().nullable(),
  publishedAt: z.iso.datetime().nullable(),
  cover: z.string().nullable(),
});

function checksum(files: Record<string, Uint8Array>) {
  const hash = createHash('sha256');
  for (const path of Object.keys(files).sort()) {
    if (path === manifest) continue;
    hash.update(JSON.stringify([path, files[path].length])).update(files[path]);
  }
  return hash.digest('hex');
}

export class PostArchive {
  private readonly files: Record<string, Uint8Array> = {};
  private size = 0;
  private count = 0;

  add(path: string, bytes: Uint8Array) {
    this.size += bytes.length;
    if (this.size > MAX_ARCHIVE_BYTES || ++this.count >= MAX_ENTRIES) {
      throw new BadRequestException('空间导出超过 100 MB 或 4999 个文件上限');
    }
    this.files[path] = bytes;
  }

  finish() {
    this.files[manifest] = strToU8(JSON.stringify({ version: 1, sha256: checksum(this.files) }));
    // 原图已经压缩。只使用 ZIP STORE，导入时可直接按实际字节数限制内存。
    const zip = zipSync(this.files, { level: 0 });
    if (zip.length > MAX_ARCHIVE_BYTES) throw new BadRequestException('导出包超过 100 MB');
    return zip;
  }
}

/** 只接收本站导出格式，不解压到磁盘，不执行 frontmatter 中的脚本。 */
export function readPostArchive(buffer: Buffer) {
  try {
    if (buffer.length > MAX_ARCHIVE_BYTES || buffer.length < 22) throw new Error();
    const paths = new Set<string>();
    let total = 0;
    const files = unzipSync(buffer, {
      filter({ name, size, originalSize, compression }) {
        total += size;
        if (compression !== 0 || size !== originalSize || total > buffer.length ||
            paths.has(name) || paths.size >= MAX_ENTRIES) throw new Error();
        if (name === manifest) {
          if (size > 1024) throw new Error();
        } else if (imagePath.test(name)) {
          if (size > MAX_FILE_BYTES) throw new Error();
        } else if (!markdownPath.test(name) || size > 8 * 1024 * 1024) {
          throw new Error();
        }
        paths.add(name);
        return true;
      },
    });
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const info = JSON.parse(decoder.decode(files[manifest]));
    if (info.version !== 1 || info.sha256 !== checksum(files)) throw new Error();
    const posts = Object.keys(files).filter(path => markdownPath.test(path)).map(path => {
      const raw = decoder.decode(files[path]);
      const end = raw.indexOf('\n---\n', 4);
      if (!raw.startsWith('---\n') || end < 4 || end > 65536) throw new Error();
      // 导出器固定使用每行一个 JSON 字面量，正文保持原样（含前后空行）。
      const fields = Object.fromEntries(raw.slice(4, end).split('\n').map(line => {
        const separator = line.indexOf(': ');
        return [line.slice(0, separator), JSON.parse(line.slice(separator + 2))];
      }));
      const contentMd = raw.slice(end + 5);
      if (contentMd.length > MAX_POST_CONTENT_LENGTH) throw new Error();
      return { ...metadata.parse(fields), contentMd };
    });
    if (!posts.length) throw new Error();
    const images = new Map<string, Buffer>();
    for (const path of paths) {
      if (!imagePath.test(path)) continue;
      const bytes = files[path];
      images.set('./' + path, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length));
    }
    return { posts, images };
  } catch {
    throw new BadRequestException('空间 ZIP 不完整或格式不支持，请使用「导出文章」生成的原始 ZIP');
  }
}

/**
 * 技能 zip 解析（Node 版，与 Web 端 apps/web/lib/skill-archive.ts 规则保持一致）。
 *
 * 规则：
 * - 一次只上传一个技能：zip 中必须恰好存在一个 SKILL.md，多个直接报错；
 * - 跳过 macOS 资源叉（__MACOSX）、隐藏项（. 开头）与 node_modules；
 * - 附属文件剥离 SKILL.md 所在目录前缀后，以 POSIX 相对路径对齐 files[].path；
 * - 纯文本契约：拒绝二进制与非法 UTF-8，单文件 ≤ MAX_ASSET_CONTENT_LENGTH 字符，总数 ≤ MAX_ASSET_FILES；
 * - 若 SKILL.md 同级存在 .mosaic.json，单独解析为 meta（不放入附属文件），供 push 判断 create / update。
 *
 * 零第三方 zip 依赖：读中央目录拿元信息，用 node:zlib 的 inflateRawSync 逐个解压。
 */
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import {
  MAX_ASSET_CONTENT_LENGTH,
  MAX_ASSET_FILES,
  MAX_MEMORY_TITLE_LENGTH,
} from '@maple/shared';
import type { SkillFile } from './skill-dir.js';
import type { AssetMeta } from './asset-meta.js';

/** 技能主文件名 */
const SKILL_MAIN_FILE = 'SKILL.md';
/** 元数据文件名 */
const META_FILE = '.mosaic.json';
/** 路径长度上限（与 AssetFileInputSchema 一致） */
const MAX_PATH_LENGTH = 500;
/** 单文件解压后的原始字节上限（50,000 个最长 3 字节的 UTF-8 字符 + 余量） */
const MAX_FILE_BYTES = MAX_ASSET_CONTENT_LENGTH * 4;

/** zip 解析结果 */
export interface SkillZipContents {
  /** SKILL.md 正文（主内容） */
  content: string;
  /** 附属文件（不含 SKILL.md 与 .mosaic.json，按 path 升序） */
  files: SkillFile[];
  /** zip 内 .mosaic.json（存在且合法时），否则 null */
  meta: AssetMeta | null;
  /** 技能根目录名（zip 内 SKILL.md 所在目录名，根下直接放 SKILL.md 时回退 zip 文件名） */
  rootName: string;
}

/** 解析失败的领域错误（message 可直接展示给用户） */
export class SkillArchiveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SkillArchiveError';
  }
}

type ArchiveEntry = {
  path: string;
  isExecutable: boolean;
  read: () => Uint8Array;
};

/**
 * 解析单个 zip 文件。
 * @param zipPath zip 文件绝对/相对路径
 * @throws SkillArchiveError 文件不可读、不是合法 zip、缺少/多个 SKILL.md、含二进制或超限文件
 */
export function parseSkillZip(zipPath: string): SkillZipContents {
  let bytes: Uint8Array;
  try {
    const buf = readFileSync(zipPath);
    bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  } catch {
    throw new SkillArchiveError(`zip 文件读取失败：${zipPath}`);
  }

  const zipName = zipPath.replace(/\\/g, '/').split('/').pop() ?? zipPath;
  const rootHint = zipName.replace(/\.zip$/i, '').trim() || '未命名技能';
  const entries = readZipEntries(bytes);

  // 路径清洗与跳过
  const cleaned: ArchiveEntry[] = [];
  for (const entry of entries) {
    const normalized = normalizeEntryPath(entry.path);
    if (!normalized) {
      throw new SkillArchiveError(`zip 内存在非法路径：${entry.path}`);
    }
    if (shouldSkipPath(normalized)) continue;
    cleaned.push({ ...entry, path: normalized });
  }

  // 一次只能上传一个技能：必须恰好一个 SKILL.md
  const mainEntries = cleaned.filter(
    (entry) => entry.path === SKILL_MAIN_FILE || entry.path.endsWith(`/${SKILL_MAIN_FILE}`),
  );
  if (mainEntries.length === 0) {
    throw new SkillArchiveError(
      `zip 内缺少 ${SKILL_MAIN_FILE}：请把技能放在一个包含 ${SKILL_MAIN_FILE} 的文件夹里再打包`,
    );
  }
  if (mainEntries.length > 1) {
    const found = mainEntries.map((entry) => entry.path).join('、');
    throw new SkillArchiveError(
      `一次只能上传一个技能：zip 中检测到多个 ${SKILL_MAIN_FILE}（${found}）`,
    );
  }

  const mainEntry = mainEntries[0];
  // 含尾部 / 的目录前缀；SKILL.md 直接在 zip 根下时为空串
  const rootPrefix = mainEntry.path.slice(0, mainEntry.path.length - SKILL_MAIN_FILE.length);

  const content = decodeTextFile(mainEntry.read(), SKILL_MAIN_FILE);
  if (!content.trim()) {
    throw new SkillArchiveError(`${SKILL_MAIN_FILE} 内容为空，无法上传`);
  }
  if (content.length > MAX_ASSET_CONTENT_LENGTH) {
    throw new SkillArchiveError(`${SKILL_MAIN_FILE} 超过 ${MAX_ASSET_CONTENT_LENGTH} 字符上限`);
  }

  // 附属文件：只取 SKILL.md 所在目录下的条目（zip 里的无关旁支文件忽略）
  const fileEntries = cleaned.filter(
    (entry) =>
      entry !== mainEntry &&
      (rootPrefix === '' || entry.path.startsWith(rootPrefix)),
  );
  if (fileEntries.length > MAX_ASSET_FILES) {
    throw new SkillArchiveError(
      `附属文件数量超过上限（最多 ${MAX_ASSET_FILES} 个，当前 ${fileEntries.length} 个）`,
    );
  }

  const files: SkillFile[] = [];
  const seen = new Set<string>();
  for (const entry of fileEntries) {
    const relPath = entry.path.slice(rootPrefix.length);
    if (!relPath || relPath === SKILL_MAIN_FILE) continue;
    if (relPath.length > MAX_PATH_LENGTH) {
      throw new SkillArchiveError(`文件路径超过 ${MAX_PATH_LENGTH} 个字符：${relPath.slice(0, 60)}…`);
    }
    if (seen.has(relPath)) {
      throw new SkillArchiveError(`文件路径重复：${relPath}`);
    }
    seen.add(relPath);

    const text = decodeTextFile(entry.read(), relPath);
    if (text.length > MAX_ASSET_CONTENT_LENGTH) {
      throw new SkillArchiveError(
        `文件 ${relPath} 超过单个文件 ${MAX_ASSET_CONTENT_LENGTH} 字符上限`,
      );
    }
    files.push({ path: relPath, content: text, isExecutable: entry.isExecutable });
  }
  files.sort((a, b) => a.path.localeCompare(b.path));

  const meta = readZipMeta(entries, `${rootPrefix}${META_FILE}`);
  const rootName = resolveRootName(rootPrefix, rootHint);
  return { content, files, meta, rootName };
}

/* ------------------------------ 组装辅助 ------------------------------ */

function normalizeEntryPath(raw: string): string | null {
  const normalized = raw.replace(/\\/g, '/').replace(/^\.\/+/, '');
  if (!normalized || normalized.startsWith('/')) return null;
  const segments = normalized
    .split('/')
    .filter((segment) => segment.length > 0 && segment !== '.');
  if (segments.length === 0) return null;
  if (segments.some((segment) => segment === '..')) return null;
  return segments.join('/');
}

function shouldSkipPath(entryPath: string): boolean {
  return entryPath
    .split('/')
    .some(
      (segment) =>
        segment === '__MACOSX' ||
        segment === 'node_modules' ||
        segment.startsWith('.'),
    );
}

function resolveRootName(rootPrefix: string, hint: string): string {
  const segments = rootPrefix.split('/').filter(Boolean);
  return (segments[segments.length - 1] ?? hint).slice(0, MAX_MEMORY_TITLE_LENGTH);
}

/** 从 zip 中读取 .mosaic.json（隐藏项已被 cleaned 跳过，故在原始条目里查找）；损坏时返回 null */
function readZipMeta(entries: ArchiveEntry[], metaPath: string): AssetMeta | null {
  for (const entry of entries) {
    if (normalizeEntryPath(entry.path) !== metaPath) continue;
    try {
      const raw = decodeTextFile(entry.read(), META_FILE);
      const parsed = JSON.parse(raw) as Partial<AssetMeta> | null;
      if (parsed && typeof parsed === 'object' && typeof parsed.type === 'string') {
        return parsed as AssetMeta;
      }
      return null;
    } catch {
      return null;
    }
  }
  return null;
}

/** 纯文本解码：含 NUL 字节视为二进制，非法 UTF-8 直接拒绝 */
function decodeTextFile(bytes: Uint8Array, filePath: string): string {
  const sampleLength = Math.min(bytes.byteLength, 8000);
  for (let index = 0; index < sampleLength; index += 1) {
    if (bytes[index] === 0) {
      throw new SkillArchiveError(`不支持二进制文件：${filePath}（技能文件必须是 UTF-8 文本）`);
    }
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new SkillArchiveError(`文件 ${filePath} 不是有效的 UTF-8 文本，无法上传`);
  }
}

/* ------------------------------ ZIP 解析 ------------------------------ */

const EOCD_SIGNATURE = 0x06054b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
const ZIP64_EOCD_SIGNATURE = 0x06064b50;
const CENTRAL_DIR_SIGNATURE = 0x02014b50;
const LOCAL_HEADER_SIGNATURE = 0x04034b50;

function readZipEntries(bytes: Uint8Array): ArchiveEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = findEocdOffset(view);
  if (eocdOffset < 0) {
    throw new SkillArchiveError('不是有效的 zip 文件（找不到中央目录结束标记）');
  }

  let totalEntries = view.getUint16(eocdOffset + 10, true);
  let cdSize = view.getUint32(eocdOffset + 12, true);
  let cdOffset = view.getUint32(eocdOffset + 16, true);

  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    const locatorOffset = eocdOffset - 20;
    if (locatorOffset < 0 || view.getUint32(locatorOffset, true) !== ZIP64_LOCATOR_SIGNATURE) {
      throw new SkillArchiveError('zip 文件已损坏：缺少 ZIP64 目录定位记录');
    }
    const zip64Offset = toSafeNumber(view.getBigUint64(locatorOffset + 8, true));
    if (zip64Offset + 56 > bytes.byteLength || view.getUint32(zip64Offset, true) !== ZIP64_EOCD_SIGNATURE) {
      throw new SkillArchiveError('zip 文件已损坏：ZIP64 目录记录解析失败');
    }
    totalEntries = toSafeNumber(view.getBigUint64(zip64Offset + 32, true));
    cdSize = toSafeNumber(view.getBigUint64(zip64Offset + 40, true));
    cdOffset = toSafeNumber(view.getBigUint64(zip64Offset + 48, true));
  }

  if (cdOffset + cdSize > bytes.byteLength) {
    throw new SkillArchiveError('zip 文件已损坏：中央目录越界');
  }

  const entries: ArchiveEntry[] = [];
  let offset = cdOffset;
  for (let index = 0; index < totalEntries; index += 1) {
    if (offset + 46 > bytes.byteLength || view.getUint32(offset, true) !== CENTRAL_DIR_SIGNATURE) {
      throw new SkillArchiveError('zip 文件已损坏：中央目录条目解析失败');
    }
    const versionMadeBy = view.getUint16(offset + 4, true);
    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const diskNumberStart = view.getUint16(offset + 34, true);
    const externalAttrs = view.getUint32(offset + 38, true);
    const localHeaderOffset = view.getUint32(offset + 42, true);

    const nameStart = offset + 46;
    const rawName = decodeZipName(bytes.subarray(nameStart, nameStart + nameLength), flags);
    offset = nameStart + nameLength + extraLength + commentLength;

    if (diskNumberStart !== 0) {
      throw new SkillArchiveError('不支持分卷 zip，请合并为单文件后再上传');
    }
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localHeaderOffset === 0xffffffff) {
      throw new SkillArchiveError(`zip 内文件过大，不支持上传：${rawName}`);
    }

    const hostOs = versionMadeBy >> 8;
    const unixMode = hostOs === 3 ? externalAttrs >>> 16 : 0;
    const fileType = unixMode & 0o170000;
    if (rawName.endsWith('/') || fileType === 0o040000 || fileType === 0o120000) {
      continue;
    }

    entries.push({
      path: rawName,
      isExecutable: (unixMode & 0o111) !== 0,
      read: () => {
        if (uncompressedSize > MAX_FILE_BYTES) {
          throw new SkillArchiveError(
            `文件 ${rawName} 超过单个文件 ${MAX_ASSET_CONTENT_LENGTH} 字符上限`,
          );
        }
        if (localHeaderOffset + 30 > bytes.byteLength || view.getUint32(localHeaderOffset, true) !== LOCAL_HEADER_SIGNATURE) {
          throw new SkillArchiveError(`zip 文件已损坏：${rawName} 的本地文件头解析失败`);
        }
        const localNameLength = view.getUint16(localHeaderOffset + 26, true);
        const localExtraLength = view.getUint16(localHeaderOffset + 28, true);
        const dataStart = localHeaderOffset + 30 + localNameLength + localExtraLength;
        const dataEnd = dataStart + compressedSize;
        if (dataEnd > bytes.byteLength) {
          throw new SkillArchiveError(`zip 文件已损坏：${rawName} 的数据越界`);
        }
        const compressed = bytes.subarray(dataStart, dataEnd);
        if (method === 0) return compressed;
        if (method === 8) return inflateRaw(compressed, rawName);
        throw new SkillArchiveError(`不支持的 zip 压缩方式（method=${method}）：${rawName}`);
      },
    });
  }
  return entries;
}

function findEocdOffset(view: DataView): number {
  if (view.byteLength < 22) return -1;
  const minOffset = Math.max(0, view.byteLength - 22 - 0xffff);
  for (let offset = view.byteLength - 22; offset >= minOffset; offset -= 1) {
    if (view.getUint32(offset, true) === EOCD_SIGNATURE) return offset;
  }
  return -1;
}

function decodeZipName(raw: Uint8Array, flags: number): string {
  if ((flags & 0x800) !== 0) return new TextDecoder('utf-8').decode(raw);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(raw);
  } catch {
    try {
      return new TextDecoder('gbk').decode(raw);
    } catch {
      return new TextDecoder('utf-8').decode(raw);
    }
  }
}

/** deflate-raw 同步解压（maxOutputLength 防 zip 炸弹） */
function inflateRaw(data: Uint8Array, name: string): Uint8Array {
  try {
    return new Uint8Array(inflateRawSync(data, { maxOutputLength: MAX_FILE_BYTES }));
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ERR_BUFFER_TOO_LARGE' || err instanceof RangeError) {
      throw new SkillArchiveError(
        `文件 ${name} 解压后超过单个文件 ${MAX_ASSET_CONTENT_LENGTH} 字符上限`,
      );
    }
    throw new SkillArchiveError(`zip 内文件解压失败：${name}`);
  }
}

function toSafeNumber(value: bigint): number {
  const num = Number(value);
  if (!Number.isSafeInteger(num)) {
    throw new SkillArchiveError('zip 体积或条目数超出支持范围');
  }
  return num;
}

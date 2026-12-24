/**
 * 技能导入解析：把单个 zip 包或技能文件夹还原成「SKILL.md 主内容 + 附属文件」。
 *
 * 目录约定与 CLI（packages/cli/src/util/skill-dir.ts）保持同构：
 *   my-skill/
 *   ├── SKILL.md          ← 主内容（→ asset.content，不进附属文件）
 *   ├── scripts/build.sh  ← 附属文件（zip 按 Unix 权限位判定可执行）
 *   └── references/api.md
 *
 * 规则：
 * - 一次只导入一个技能：zip / 文件夹中必须恰好存在一个 SKILL.md，多个直接报错；
 * - 跳过 macOS 资源叉（__MACOSX）、隐藏项（. 开头，含 .mosaic.json / .DS_Store）与 node_modules；
 * - 附属文件剥离 SKILL.md 所在目录前缀后，以 POSIX 相对路径对齐 files[].path；
 * - 纯文本契约：拒绝二进制文件，单文件 ≤ MAX_ASSET_CONTENT_LENGTH 字符，总数 ≤ MAX_ASSET_FILES。
 *
 * 解析全部在浏览器本地完成，不依赖第三方 zip 库：读中央目录拿元信息，
 * 再用 DecompressionStream('deflate-raw') 逐个解压。
 */
import {
  MAX_ASSET_CONTENT_LENGTH,
  MAX_ASSET_FILES,
  MAX_MEMORY_TITLE_LENGTH,
  type AssetFileDto,
} from "@maple/shared";

/** 技能主文件名（与 CLI / file-tree 同一口径） */
export const SKILL_MAIN_FILE = "SKILL.md";

/** 路径长度上限（与 ReplaceFilesInputSchema 一致） */
const MAX_PATH_LENGTH = 500;
/** 单文件解码前的原始字节上限（50,000 个最长 3 字节的 UTF-8 字符 + 余量） */
const MAX_FILE_BYTES = MAX_ASSET_CONTENT_LENGTH * 4;

/** 解析结果：主内容 + 附属文件 + 建议标题 */
export type ParsedSkill = {
  /** 技能根目录名（文件夹名 / zip 内 SKILL.md 所在目录名），兜底标题 */
  rootName: string;
  /** 建议标题：frontmatter name → 首个一级标题 → rootName */
  suggestedTitle: string;
  /** SKILL.md 正文（主内容） */
  content: string;
  /** 附属文件（不含 SKILL.md，按 path 升序） */
  files: AssetFileDto[];
};

/** 解析失败的领域错误（message 可直接展示给用户） */
export class SkillArchiveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SkillArchiveError";
  }
}

/**
 * 解析中间态条目。
 * isExecutable 为 "auto" 表示来源（文件夹）读不到权限位，由 shebang 兜底推断。
 */
type ArchiveEntry = {
  path: string;
  isExecutable: boolean | "auto";
  read: () => Promise<Uint8Array>;
};

/* ------------------------------ 对外入口 ------------------------------ */

/** 解析 zip 文件（浏览器 File，内容整体读入内存） */
export async function parseSkillZip(file: File): Promise<ParsedSkill> {
  const buffer = await file.arrayBuffer();
  const entries = readZipEntries(new Uint8Array(buffer));
  const rootHint = file.name.replace(/\.zip$/i, "").trim() || "未命名技能";
  return assembleSkill(entries, rootHint);
}

/**
 * 解析技能文件夹：入参为「相对路径 + File」。
 * - 选择器：webkitRelativePath 自带顶层文件夹名；
 * - 拖拽：由 walkDirectoryEntry 递归拼出同等结构。
 */
export async function parseSkillFolder(
  entries: { path: string; file: File }[],
): Promise<ParsedSkill> {
  const archiveEntries: ArchiveEntry[] = entries.map(({ path, file }) => ({
    path,
    isExecutable: "auto",
    read: async () => new Uint8Array(await file.arrayBuffer()),
  }));
  const firstSegment = entries[0]?.path.split("/").find(Boolean) ?? "";
  const rootHint = firstSegment && firstSegment !== SKILL_MAIN_FILE ? firstSegment : "未命名技能";
  return assembleSkill(archiveEntries, rootHint);
}

/** 解析 <input webkitdirectory> 选择的文件列表 */
export async function parseSkillFolderInput(files: FileList | File[]): Promise<ParsedSkill> {
  const entries = Array.from(files).map((file) => ({
    path: file.webkitRelativePath || file.name,
    file,
  }));
  if (entries.length === 0) {
    throw new SkillArchiveError("文件夹为空，请选择一个包含 SKILL.md 的技能文件夹");
  }
  return parseSkillFolder(entries);
}

/** 解析拖拽结果：只接受单个 zip 包或单个文件夹（一次只导入一个技能） */
export async function parseSkillDrop(dataTransfer: DataTransfer): Promise<ParsedSkill> {
  const items = Array.from(dataTransfer.items).filter((item) => item.kind === "file");
  if (items.length === 0) {
    throw new SkillArchiveError("没有检测到文件，请拖入一个 zip 包或技能文件夹");
  }

  // 拖入文件夹时 items 只给目录入口，需要递归遍历；zip 则是普通文件入口
  const entries = items
    .map((item) => (typeof item.webkitGetAsEntry === "function" ? item.webkitGetAsEntry() : null))
    .filter((entry): entry is FileSystemEntry => entry !== null);

  if (entries.length === 0) {
    // 兜底：拿不到 entry 的环境只能按普通文件处理
    const files = Array.from(dataTransfer.files);
    if (files.length !== 1) {
      throw new SkillArchiveError("一次只能导入一个技能，请只拖入一个 zip 包或技能文件夹");
    }
    return parseDroppedFile(files[0]);
  }
  if (entries.length > 1) {
    throw new SkillArchiveError("一次只能导入一个技能，请只拖入一个 zip 包或技能文件夹");
  }

  const entry = entries[0];
  try {
    if (entry.isDirectory) {
      const collected: { path: string; file: File }[] = [];
      await walkDirectoryEntry(entry as FileSystemDirectoryEntry, entry.name, collected);
      if (collected.length === 0) {
        throw new SkillArchiveError("文件夹为空，请选择一个包含 SKILL.md 的技能文件夹");
      }
      return await parseSkillFolder(collected);
    }
    const file = await fileFromEntry(entry as FileSystemFileEntry);
    return await parseDroppedFile(file);
  } catch (error) {
    if (error instanceof SkillArchiveError) throw error;
    throw new SkillArchiveError("读取拖入内容失败，请改用「选择 zip」或「选择文件夹」按钮导入");
  }
}

/* ------------------------------ 组装与校验 ------------------------------ */

/** 组装技能：定位唯一 SKILL.md、剥离根目录前缀、逐文件校验纯文本契约 */
async function assembleSkill(entries: ArchiveEntry[], rootNameHint: string): Promise<ParsedSkill> {
  const cleaned: ArchiveEntry[] = [];
  for (const entry of entries) {
    const path = normalizeEntryPath(entry.path);
    if (!path) {
      throw new SkillArchiveError(`存在非法路径：${entry.path}`);
    }
    if (shouldSkipPath(path)) continue;
    cleaned.push({ ...entry, path });
  }

  // 一次只能导入一个技能：按 SKILL.md 定位唯一技能根目录
  const mainEntries = cleaned.filter(
    (entry) => entry.path === SKILL_MAIN_FILE || entry.path.endsWith(`/${SKILL_MAIN_FILE}`),
  );
  if (mainEntries.length === 0) {
    throw new SkillArchiveError(
      `缺少 ${SKILL_MAIN_FILE}：请把技能放在一个包含 ${SKILL_MAIN_FILE} 的文件夹里再导入`,
    );
  }
  if (mainEntries.length > 1) {
    const found = mainEntries.map((entry) => entry.path).join("、");
    throw new SkillArchiveError(
      `一次只能导入一个技能：检测到多个 ${SKILL_MAIN_FILE}（${found}）`,
    );
  }

  const mainEntry = mainEntries[0];
  const mainPath = mainEntry.path;
  // 含尾部 / 的目录前缀，根目录下直接放 SKILL.md 时为空串
  const rootPrefix = mainPath === SKILL_MAIN_FILE ? "" : mainPath.slice(0, mainPath.length - SKILL_MAIN_FILE.length);

  // 主内容
  const content = decodeTextFile(await mainEntry.read(), SKILL_MAIN_FILE);
  if (!content.trim()) {
    throw new SkillArchiveError(`${SKILL_MAIN_FILE} 内容为空，无法导入`);
  }
  if (content.length > MAX_ASSET_CONTENT_LENGTH) {
    throw new SkillArchiveError(
      `${SKILL_MAIN_FILE} 超过 ${MAX_ASSET_CONTENT_LENGTH} 字符上限，无法导入`,
    );
  }

  // 附属文件：只取 SKILL.md 所在目录下的条目（zip 里的无关旁支文件忽略）
  const fileEntries = cleaned.filter(
    (entry) =>
      entry !== mainEntry &&
      (rootPrefix === "" || entry.path.startsWith(rootPrefix)),
  );
  if (fileEntries.length > MAX_ASSET_FILES) {
    throw new SkillArchiveError(
      `附属文件数量超过上限（最多 ${MAX_ASSET_FILES} 个，当前 ${fileEntries.length} 个）`,
    );
  }

  const files: AssetFileDto[] = [];
  const seen = new Set<string>();
  for (const entry of fileEntries) {
    const path = entry.path.slice(rootPrefix.length);
    if (!path || path === SKILL_MAIN_FILE) continue;
    if (path.length > MAX_PATH_LENGTH) {
      throw new SkillArchiveError(`文件路径超过 ${MAX_PATH_LENGTH} 个字符：${path.slice(0, 60)}…`);
    }
    if (seen.has(path)) {
      throw new SkillArchiveError(`文件路径重复：${path}`);
    }
    seen.add(path);

    const bytes = await entry.read();
    if (bytes.byteLength > MAX_FILE_BYTES) {
      throw new SkillArchiveError(
        `文件 ${path} 超过单个文件 ${MAX_ASSET_CONTENT_LENGTH} 字符上限`,
      );
    }
    const text = decodeTextFile(bytes, path);
    if (text.length > MAX_ASSET_CONTENT_LENGTH) {
      throw new SkillArchiveError(
        `文件 ${path} 超过单个文件 ${MAX_ASSET_CONTENT_LENGTH} 字符上限`,
      );
    }
    const isExecutable =
      entry.isExecutable === "auto" ? text.startsWith("#!") : entry.isExecutable;
    files.push({ path, content: text, isExecutable });
  }
  files.sort((a, b) => a.path.localeCompare(b.path));

  const rootName = resolveRootName(rootPrefix, rootNameHint);
  return {
    rootName,
    suggestedTitle: extractSuggestedTitle(content, rootName),
    content,
    files,
  };
}

/** 规整相对路径：\ → /，去掉 ./ 前缀；绝对路径与 .. 越界判非法（返回 null） */
function normalizeEntryPath(raw: string): string | null {
  const normalized = raw.replace(/\\/g, "/").replace(/^\.\/+/, "");
  if (!normalized || normalized.startsWith("/")) return null;
  const segments = normalized
    .split("/")
    .filter((segment) => segment.length > 0 && segment !== ".");
  if (segments.length === 0) return null;
  if (segments.some((segment) => segment === "..")) return null;
  return segments.join("/");
}

/** 跳过的条目：__MACOSX 资源叉、隐藏项（. 开头）、node_modules（与 CLI 同口径） */
function shouldSkipPath(path: string): boolean {
  return path
    .split("/")
    .some(
      (segment) =>
        segment === "__MACOSX" ||
        segment === "node_modules" ||
        segment.startsWith("."),
    );
}

/** 根目录名：取 SKILL.md 所在目录最后一段，缺失时回退来源名 */
function resolveRootName(rootPrefix: string, hint: string): string {
  const segments = rootPrefix.split("/").filter(Boolean);
  return segments[segments.length - 1] ?? hint;
}

/**
 * 提取 SKILL.md frontmatter 的 description（卡片预览用）。
 *
 * 与 extractSuggestedTitle 同一套 frontmatter 正则：只认顶层 description 字段，
 * 支持单行 / 引号包裹 / 折行续行与 `|`、`>` 块标量（块标量折叠为单行展示）。
 * 没有 frontmatter 或没有该字段时返回 null，由调用方决定回退文案。
 */
export function extractSkillDescription(content: string): string | null {
  const frontmatter = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
  if (!frontmatter) return null;
  const lines = frontmatter[1].split(/\r?\n/);
  const startIndex = lines.findIndex((line) => /^description\s*:/.test(line));
  if (startIndex === -1) return null;

  const headerValue = lines[startIndex].replace(/^description\s*:/, "").trim();
  // 后续缩进行属于同一个值（折行续行或块标量）；顶格新键或空行结尾即结束
  const continuation: string[] = [];
  for (let index = startIndex + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.trim() === "") {
      continuation.push("");
    } else if (/^\s/.test(line)) {
      continuation.push(line);
    } else {
      break;
    }
  }
  while (continuation.length > 0 && continuation[continuation.length - 1] === "") {
    continuation.pop();
  }

  const blockStyle = /^([|>])[+-]?\d*$/.exec(headerValue)?.[1];
  if (blockStyle) {
    const indents = continuation
      .filter((line) => line.trim() !== "")
      .map((line) => line.match(/^\s*/)?.[0].length ?? 0);
    const minIndent = indents.length > 0 ? Math.min(...indents) : 0;
    const blockLines = continuation.map((line) => line.slice(minIndent).trimEnd());
    const value =
      blockStyle === "|"
        ? blockLines.join("\n").trim()
        : blockLines.join(" ").replace(/\s+/g, " ").trim();
    return value || null;
  }

  const value = stripQuotes(
    [headerValue, ...continuation.map((line) => line.trim())].filter(Boolean).join(" ").trim(),
  );
  return value || null;
}

/** 建议标题：frontmatter name → 首个一级标题 → 根目录名 */
function extractSuggestedTitle(content: string, rootName: string): string {
  const frontmatter = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
  if (frontmatter) {
    const nameLine = /^name:\s*(.+?)\s*$/m.exec(frontmatter[1]);
    if (nameLine) {
      const name = stripQuotes(nameLine[1].trim());
      if (name) return truncateTitle(name);
    }
  }
  const heading = /^#\s+(.+?)\s*$/m.exec(content);
  if (heading) {
    const title = heading[1].trim();
    if (title) return truncateTitle(title);
  }
  return truncateTitle(rootName);
}

function stripQuotes(value: string): string {
  if (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return value.slice(1, -1).trim();
    }
  }
  return value;
}

function truncateTitle(value: string): string {
  return value.slice(0, MAX_MEMORY_TITLE_LENGTH);
}

/** 纯文本解码：含 NUL 字节视为二进制，非法 UTF-8 直接拒绝 */
function decodeTextFile(bytes: Uint8Array, path: string): string {
  const sampleLength = Math.min(bytes.byteLength, 8000);
  for (let index = 0; index < sampleLength; index += 1) {
    if (bytes[index] === 0) {
      throw new SkillArchiveError(`不支持二进制文件：${path}（技能文件必须是 UTF-8 文本）`);
    }
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new SkillArchiveError(`文件 ${path} 不是有效的 UTF-8 文本，无法导入`);
  }
}

/* ------------------------------ ZIP 解析 ------------------------------ */

const EOCD_SIGNATURE = 0x06054b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
const ZIP64_EOCD_SIGNATURE = 0x06064b50;
const CENTRAL_DIR_SIGNATURE = 0x02014b50;
const LOCAL_HEADER_SIGNATURE = 0x04034b50;

/** 从 zip 中央目录读出条目元信息；文件内容按需读取（惰性解压） */
function readZipEntries(bytes: Uint8Array): ArchiveEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = findEocdOffset(view);
  if (eocdOffset < 0) {
    throw new SkillArchiveError("不是有效的 zip 文件（找不到中央目录结束标记）");
  }

  let totalEntries = view.getUint16(eocdOffset + 10, true);
  let cdSize = view.getUint32(eocdOffset + 12, true);
  let cdOffset = view.getUint32(eocdOffset + 16, true);

  // ZIP64：字段溢出时从 ZIP64 EOCD 记录读取真实值
  if (
    totalEntries === 0xffff ||
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff
  ) {
    const locatorOffset = eocdOffset - 20;
    if (
      locatorOffset < 0 ||
      view.getUint32(locatorOffset, true) !== ZIP64_LOCATOR_SIGNATURE
    ) {
      throw new SkillArchiveError("zip 文件已损坏：缺少 ZIP64 目录定位记录");
    }
    const zip64Offset = toSafeNumber(view.getBigUint64(locatorOffset + 8, true));
    if (
      zip64Offset + 56 > bytes.byteLength ||
      view.getUint32(zip64Offset, true) !== ZIP64_EOCD_SIGNATURE
    ) {
      throw new SkillArchiveError("zip 文件已损坏：ZIP64 目录记录解析失败");
    }
    totalEntries = toSafeNumber(view.getBigUint64(zip64Offset + 32, true));
    cdSize = toSafeNumber(view.getBigUint64(zip64Offset + 40, true));
    cdOffset = toSafeNumber(view.getBigUint64(zip64Offset + 48, true));
  }

  if (cdOffset + cdSize > bytes.byteLength) {
    throw new SkillArchiveError("zip 文件已损坏：中央目录越界");
  }

  const entries: ArchiveEntry[] = [];
  let offset = cdOffset;
  for (let index = 0; index < totalEntries; index += 1) {
    if (
      offset + 46 > bytes.byteLength ||
      view.getUint32(offset, true) !== CENTRAL_DIR_SIGNATURE
    ) {
      throw new SkillArchiveError("zip 文件已损坏：中央目录条目解析失败");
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
    const rawName = decodeZipName(
      bytes.subarray(nameStart, nameStart + nameLength),
      flags,
    );
    offset = nameStart + nameLength + extraLength + commentLength;

    if (diskNumberStart !== 0) {
      throw new SkillArchiveError("不支持分卷 zip，请合并为单文件后再导入");
    }
    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localHeaderOffset === 0xffffffff
    ) {
      throw new SkillArchiveError(`zip 内文件过大，不支持导入：${rawName}`);
    }

    const hostOs = versionMadeBy >> 8;
    const unixMode = hostOs === 3 ? externalAttrs >>> 16 : 0;
    const fileType = unixMode & 0o170000;
    // 目录与符号链接都不是可导入的文本文件
    if (
      rawName.endsWith("/") ||
      fileType === 0o040000 ||
      fileType === 0o120000
    ) {
      continue;
    }

    entries.push({
      path: rawName,
      isExecutable: (unixMode & 0o111) !== 0,
      read: async () => {
        if (uncompressedSize > MAX_FILE_BYTES) {
          throw new SkillArchiveError(
            `文件 ${rawName} 超过单个文件 ${MAX_ASSET_CONTENT_LENGTH} 字符上限`,
          );
        }
        const localOffset = localHeaderOffset;
        if (
          localOffset + 30 > bytes.byteLength ||
          view.getUint32(localOffset, true) !== LOCAL_HEADER_SIGNATURE
        ) {
          throw new SkillArchiveError(`zip 文件已损坏：${rawName} 的本地文件头解析失败`);
        }
        const localNameLength = view.getUint16(localOffset + 26, true);
        const localExtraLength = view.getUint16(localOffset + 28, true);
        const dataStart = localOffset + 30 + localNameLength + localExtraLength;
        const dataEnd = dataStart + compressedSize;
        if (dataEnd > bytes.byteLength) {
          throw new SkillArchiveError(`zip 文件已损坏：${rawName} 的数据越界`);
        }
        const compressed = bytes.subarray(dataStart, dataEnd);
        if (method === 0) return compressed;
        if (method === 8) return inflateRaw(compressed, rawName);
        throw new SkillArchiveError(
          `不支持的 zip 压缩方式（method=${method}）：${rawName}`,
        );
      },
    });
  }
  return entries;
}

/** 从尾部向前扫描中央目录结束标记（注释最长 65535 字节） */
function findEocdOffset(view: DataView): number {
  if (view.byteLength < 22) return -1;
  const minOffset = Math.max(0, view.byteLength - 22 - 0xffff);
  for (let offset = view.byteLength - 22; offset >= minOffset; offset -= 1) {
    if (view.getUint32(offset, true) === EOCD_SIGNATURE) return offset;
  }
  return -1;
}

/** zip 条目名解码：UTF-8 优先；老式 Windows zip（未置 UTF-8 标志）回退 GBK */
function decodeZipName(raw: Uint8Array, flags: number): string {
  if ((flags & 0x800) !== 0) return new TextDecoder("utf-8").decode(raw);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(raw);
  } catch {
    try {
      return new TextDecoder("gbk").decode(raw);
    } catch {
      return new TextDecoder("utf-8").decode(raw);
    }
  }
}

/** deflate-raw 解压：边读边累加体积，超过单文件上限立即中止（防 zip 炸弹） */
async function inflateRaw(data: Uint8Array, name: string): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new SkillArchiveError("当前浏览器不支持 zip 解压，请改用「选择文件夹」导入");
  }
  const stream = new Blob([data as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_FILE_BYTES) {
        await reader.cancel();
        throw new SkillArchiveError(
          `文件 ${name} 解压后超过单个文件 ${MAX_ASSET_CONTENT_LENGTH} 字符上限`,
        );
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof SkillArchiveError) throw error;
    throw new SkillArchiveError(`zip 内文件解压失败：${name}`);
  }
  const merged = new Uint8Array(total);
  let cursor = 0;
  for (const chunk of chunks) {
    merged.set(chunk, cursor);
    cursor += chunk.byteLength;
  }
  return merged;
}

/** BigInt 转 number：超出安全整数范围直接拒绝（防恶意超大目录） */
function toSafeNumber(value: bigint): number {
  const num = Number(value);
  if (!Number.isSafeInteger(num)) {
    throw new SkillArchiveError("zip 体积或条目数超出支持范围");
  }
  return num;
}

/* ------------------------------ 拖拽遍历 ------------------------------ */

/** 拖入单个文件：只接受 zip */
async function parseDroppedFile(file: File): Promise<ParsedSkill> {
  if (/\.zip$/i.test(file.name)) return parseSkillZip(file);
  throw new SkillArchiveError(
    `仅支持导入 zip 压缩包或技能文件夹，不支持直接拖入：${file.name}`,
  );
}

function fileFromEntry(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => {
    entry.file(
      (file) => resolve(file),
      (error) => reject(error),
    );
  });
}

function readEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => {
    reader.readEntries(
      (results) => resolve(results),
      (error) => reject(error),
    );
  });
}

/** 递归目录：readEntries 每批最多 100 条，需循环读到空批为止 */
async function walkDirectoryEntry(
  dir: FileSystemDirectoryEntry,
  prefix: string,
  out: { path: string; file: File }[],
): Promise<void> {
  const reader = dir.createReader();
  for (;;) {
    const batch = await readEntries(reader);
    if (batch.length === 0) break;
    for (const entry of batch) {
      const path = `${prefix}/${entry.name}`;
      if (entry.isDirectory) {
        await walkDirectoryEntry(entry as FileSystemDirectoryEntry, path, out);
      } else if (entry.isFile) {
        out.push({ path, file: await fileFromEntry(entry as FileSystemFileEntry) });
      }
    }
  }
}

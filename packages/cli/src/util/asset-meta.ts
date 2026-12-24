/**
 * 本地资产元数据文件（.mosaic.json）读写。
 *
 * rule push/pull 与 skill push/pull 共用：与云端资产同目录存放一份元数据，
 * 记录 id / type / title / scope / tags 等，push 时据此判断 create 或 update。
 *
 * 文件格式（人工可改，字段全部可选除 type 外）：
 *   { "id": "clx...", "type": "rule", "title": "...", "scope": "user", "tags": "a,b" }
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import type { AssetGenerationMethod } from '@maple/shared';

/** metaFromAsset 入参的最小面（AssetDto 的来源字段子集） */
export interface MetaSourceAsset {
  id: string;
  title: string;
  scope: string;
  tags: string;
  category?: string | null;
  sourceUrl?: string | null;
  generationMethod?: AssetGenerationMethod | null;
  authorName?: string | null;
  authorUrl?: string | null;
}

/** 与 .mosaic.json 对应的本地元数据 */
export interface AssetMeta {
  /** 云端资产 ID；缺省表示尚未推送过（push 时执行 create） */
  id?: string;
  type: 'memory' | 'rule' | 'skill';
  title?: string;
  scope?: 'user' | 'project';
  /** 逗号分隔标签串（与服务端 tags 字段同构） */
  tags?: string;
  category?: string;
  sourceUrl?: string;
  /** 与服务端枚举同构：ai / human / imported / derived */
  generationMethod?: AssetGenerationMethod;
  authorName?: string;
  authorUrl?: string;
}

/** 元数据文件名 */
const META_FILE = '.mosaic.json';

/**
 * 读取目录下 .mosaic.json。
 * 文件不存在或 JSON 损坏返回 null（不抛异常，push 时视为新建）。
 */
export function readAssetMeta(dir: string): AssetMeta | null {
  const file = path.join(dir, META_FILE);
  if (!existsSync(file)) {
    return null;
  }
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<AssetMeta>;
    if (typeof parsed.type !== 'string') {
      return null;
    }
    return parsed as AssetMeta;
  } catch {
    return null;
  }
}

/** 写入 .mosaic.json（目录不存在则创建） */
export function writeAssetMeta(dir: string, meta: AssetMeta): void {
  const file = path.join(dir, META_FILE);
  writeFileSync(file, `${JSON.stringify(meta, null, 2)}\n`, 'utf8');
}

/** 从 AssetDto 抽取回写本地用的元数据字段 */
export function metaFromAsset(
  type: AssetMeta['type'],
  asset: MetaSourceAsset,
): AssetMeta {
  const meta: AssetMeta = {
    id: asset.id,
    type,
    title: asset.title || undefined,
    scope: asset.scope === 'project' ? 'project' : 'user',
    tags: asset.tags || undefined,
  };
  if (asset.category) meta.category = asset.category;
  if (asset.sourceUrl) meta.sourceUrl = asset.sourceUrl;
  if (asset.generationMethod) meta.generationMethod = asset.generationMethod;
  if (asset.authorName) meta.authorName = asset.authorName;
  if (asset.authorUrl) meta.authorUrl = asset.authorUrl;
  return meta;
}

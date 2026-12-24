/**
 * 项目锚点解析：把当前 git 仓库映射到云端 ProjectAnchor。
 */
import type { ProjectAnchorDto } from '@maple/shared';
import type { MosaicApiClient } from '../api/client.js';
import {
  detectGitRemote,
  fingerprintFromRemote,
  normalizeRemoteUrl,
  projectDisplayName,
} from './detect.js';

/** 锚点解析结果 */
export interface ResolvedAnchor {
  anchor: ProjectAnchorDto;
  /** 是否为本次调用新建（服务端返回的 createdAt 极近或首次匹配） */
  isNew: boolean;
  /** 归一化 remote，用于展示 */
  normalizedRemote: string;
  /** 项目指纹 */
  fingerprint: string;
}

/**
 * 解析当前目录对应的项目锚点。
 *
 * 流程：检测 git remote → 计算 fingerprint → 调 API findOrCreate。
 * 无 remote（非 git 仓库）时返回 null，调用方据此降级为「仅用户级资产」。
 *
 * @param client 已认证的 API 客户端
 * @param cwd 工作目录，默认 process.cwd()
 */
export async function resolveProjectAnchor(
  client: MosaicApiClient,
  cwd: string = process.cwd(),
): Promise<ResolvedAnchor | null> {
  const remote = detectGitRemote(cwd);
  if (!remote) {
    return null;
  }

  const normalizedRemote = normalizeRemoteUrl(remote);
  const fingerprint = fingerprintFromRemote(remote);
  const displayName = projectDisplayName(cwd);

  const anchor = await client.findOrCreateAnchor({
    fingerprint,
    displayName,
    remoteUrl: normalizedRemote,
  });

  // 服务端 findOrCreate 不显式回传 isNew，用 createdAt 与 updatedAt 是否一致近似判断
  const isNew = anchor.createdAt === anchor.updatedAt;

  return { anchor, isNew, normalizedRemote, fingerprint };
}

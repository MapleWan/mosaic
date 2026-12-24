/**
 * 统一错误出口：所有资产管理命令的 catch 分支走这里。
 *
 * 原则（Task #13 约束）：
 *   - API 4xx → 友好中文错误；
 *   - 401 → 提示重新 `mosaic login`（无效 / 过期 token 依然会 401），并说明
 *     「部分端点当前仅 Web 会话可用」——PATCH/DELETE /assets/:id 已开放为
 *     AnyAuthGuard 双通道（PAT 可用），但收件箱 / 列表等策展端点仍限 Web 会话，
 *     CLI 无法从响应区分「token 失效」与「端点不开放 PAT」，故合并文案）；
 *   - 其余（网络错误、本地文件错误）→ 原样展示；
 *   - 统一设置 process.exitCode = 1，不抛出中断命令树。
 */
import { ApiError } from '../api/client.js';
import { SkillDirError } from './skill-dir.js';
import { error, info } from './terminal.js';

/** 统一处理错误并设置退出码；命令 catch 分支调用后直接 return */
export function handleError(err: unknown): void {
  if (err instanceof ApiError) {
    if (err.status === 401) {
      error('凭证无效，或该操作暂未开放 PAT 通道。');
      info('  · 请先运行 `mosaic login` 重新录入 PAT；');
      info('  · 若刚登录成功仍报此错，说明该端点当前仅支持 Web 会话操作，');
      info('    请前往 Mosaic Web 端执行。');
    } else if (err.status === 400) {
      error(`请求被服务端拒绝：${err.message}`);
    } else if (err.status === 403) {
      error('无权执行该操作（403）。');
    } else if (err.status === 404) {
      error(`目标不存在或无权访问（404）：${err.message}`);
    } else if (err.status === 413) {
      error('内容超出大小限制（413），请精简后再试。');
    } else if (err.status === 429) {
      error('请求过于频繁（限流 120 次/分钟），请稍后再试。');
    } else if (err.status === 0) {
      error(err.message);
    } else {
      error(`请求失败：${err.message}`);
    }
  } else if (err instanceof SkillDirError) {
    error(err.message);
  } else {
    error(err instanceof Error ? err.message : String(err));
  }
  process.exitCode = 1;
}

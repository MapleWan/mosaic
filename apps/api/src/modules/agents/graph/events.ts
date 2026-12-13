import type { AgentStreamEvent } from '@maple/shared';

/**
 * 节点向 SSE 通道写事件的唯一入口。
 *
 * `writer` 只有在图以 `streamMode: 'custom'` 跑起来时才存在（单测里直接 invoke 就是 undefined），
 * 而且客户端断开后写入会抛 —— 这两件事都不该让编排逻辑中断，所以静默吞掉。
 * 真正的用户可见失败由 run.failed 与 run 落库负责表达。
 */
export type GraphWriter = ((event: unknown) => void) | undefined;

export function emitEvent(writer: GraphWriter, event: AgentStreamEvent): void {
  if (!writer) {
    return;
  }
  try {
    writer(event);
  } catch {
    // 连接已关闭，事件没人收了；run 会以 cancelled 收尾
  }
}

"use client";

import { BanIcon, CircleAlertIcon, LoaderIcon, SquareIcon, TriangleAlertIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { AssistantRunState } from "./chat-model";
import type { AgentRunUsage } from "@maple/shared";

/**
 * 一轮运行的状态条。
 *
 * 「运行中」才给停止按钮；终止态只说明结果，不复述服务端已经写进气泡的错误文案 ——
 * 取消与失败是两件事，混成一句「稍后再试」会把用户自己按下的停止报成系统故障。
 */
export function AgentRunStatus({
  state,
  usage,
  cancelling,
  onCancel,
}: {
  state: AssistantRunState;
  usage: AgentRunUsage | null;
  cancelling: boolean;
  onCancel: () => void;
}) {
  if (state === "running") {
    return (
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <LoaderIcon className="size-3.5 animate-spin" aria-hidden />
          正在思考
          {usage && usage.steps > 0 ? `（已走 ${usage.steps} 步）` : ""}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="gap-1 text-destructive hover:bg-destructive/10 hover:text-destructive"
          disabled={cancelling}
          onClick={onCancel}
        >
          <SquareIcon className="size-3" aria-hidden />
          {cancelling ? "停止中…" : "停止"}
        </Button>
      </div>
    );
  }

  if (state === "truncated") {
    return (
      <p className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        <TriangleAlertIcon className="size-3.5" aria-hidden />
        这一轮撞到运行预算被截断了，把问题拆小一点再问一次通常更有效。
      </p>
    );
  }

  if (state === "cancelled") {
    return (
      <p className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        <BanIcon className="size-3.5" aria-hidden />
        已停止这一轮，已经跑完的步骤仍然保留。
      </p>
    );
  }

  if (state === "failed") {
    // 失败的具体原因由气泡正文渲染，这里只补一句「怎么办」
    return (
      <p className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        <CircleAlertIcon className="size-3.5 text-destructive" aria-hidden />
        这次没跑成，可以直接重发，或到「设置 / AI 模型」确认配置。
      </p>
    );
  }

  if (!usage || (usage.tokensIn === 0 && usage.tokensOut === 0)) return null;

  return (
    <p className="font-mono text-[0.65rem] text-muted-foreground">
      {usage.steps} 步 · 入 {usage.tokensIn} / 出 {usage.tokensOut} tokens ·{" "}
      {(usage.wallClockMs / 1000).toFixed(1)}s
    </p>
  );
}

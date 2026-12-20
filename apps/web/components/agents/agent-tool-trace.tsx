"use client";

import * as React from "react";
import { CircleAlertIcon, CircleCheckIcon, LoaderIcon, WrenchIcon } from "lucide-react";

import type { ToolTraceItem } from "./chat-model";

/**
 * 工具调用轨迹：本组工具进行中展开，组内最后一个工具执行完就收起，
 * 只报「调了哪个工具、多久、成没成」。
 *
 * 展开才看截断后的入参 / 结果 —— 服务端已经按 500 字截过，前端不再拼完整正文，
 * 免得用户在聊天里看到一个「假装是全文」的片段。
 */
const TOOL_TITLES: Record<string, string> = {
  "journal.getToday": "读取今天的每日记录",
  "knowledge.search": "检索我的知识库",
};

function toolLabel(tool: ToolTraceItem): string {
  return TOOL_TITLES[tool.toolKey] ?? tool.toolKey;
}

export function AgentToolTrace({ tools }: { tools: ToolTraceItem[] }) {
  const pending = tools.some((tool) => tool.ok === null);
  const failed = tools.some((tool) => tool.ok === false);

  // 半受控折叠：只在 pending 翻转时自动开合。一批连续调用（工具 A、B）算一组：
  // A 完成但 B 还在跑时保持展开，B（组内最后一个）执行完才收起；
  // 后续正文之后又调工具 C、D 时那是新的一组，各自独立开合。
  // 其余时间尊重用户手动点开 / 收起；回放时 pending 恒为 false，仍默认折叠。
  const [open, setOpen] = React.useState(pending);
  const prevPending = React.useRef(pending);
  React.useEffect(() => {
    if (prevPending.current !== pending) {
      prevPending.current = pending;
      setOpen(pending);
    }
  }, [pending]);

  if (tools.length === 0) return null;

  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="group/tool-trace rounded-[var(--radius-lg)] border border-border/60 bg-card/40"
    >
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none [&::-webkit-details-marker]:hidden">
        {pending ? (
          <LoaderIcon className="size-3.5 shrink-0 animate-spin" aria-hidden />
        ) : (
          <WrenchIcon className="size-3.5 shrink-0" aria-hidden />
        )}
        <span>
          {pending
            ? "正在调用工具"
            : tools.length === 1
              ? toolLabel(tools[0])
              : `调用 ${tools.length} 次工具`}
        </span>
        {failed && !pending && (
          <span className="inline-flex items-center gap-1 text-destructive">
            <CircleAlertIcon className="size-3.5" aria-hidden />
            有失败
          </span>
        )}
        <span
          aria-hidden
          className="ml-auto text-[0.65rem] transition-transform group-open/tool-trace:rotate-90"
        >
          ›
        </span>
      </summary>

      <ul className="flex flex-col gap-2 border-t border-border/60 px-3 py-2.5">
        {tools.map((tool) => (
          <li key={tool.callId} className="flex flex-col gap-1 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              {tool.ok === null ? (
                <LoaderIcon className="size-3.5 shrink-0 animate-spin text-muted-foreground" aria-hidden />
              ) : tool.ok ? (
                <CircleCheckIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
              ) : (
                <CircleAlertIcon className="size-3.5 shrink-0 text-destructive" aria-hidden />
              )}
              <span className="font-mono text-[0.7rem] text-foreground/80">{tool.toolKey}</span>
              <span className="text-muted-foreground">{toolLabel(tool)}</span>
              {typeof tool.latencyMs === "number" && (
                <span className="ml-auto font-mono text-[0.65rem] text-muted-foreground">
                  {(tool.latencyMs / 1000).toFixed(2)}s
                </span>
              )}
            </div>

            {tool.argsPreview && (
              <p className="mt-0.5 font-mono text-[0.68rem] break-all whitespace-pre-wrap text-muted-foreground">
                入参 {tool.argsPreview}
              </p>
            )}
            {tool.error ? (
              <p className="text-[0.72rem] text-destructive">{tool.error}</p>
            ) : tool.resultPreview ? (
              <p className="text-[0.72rem] break-words whitespace-pre-wrap text-muted-foreground">
                {tool.resultPreview}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
    </details>
  );
}

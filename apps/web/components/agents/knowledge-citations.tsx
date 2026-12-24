import Link from "next/link";
import { BookOpenTextIcon, BrainIcon, CalendarDaysIcon, ChevronRightIcon, QuoteIcon, StickyNoteIcon } from "lucide-react";
import type { KnowledgeCitationsPayload, KnowledgeSearchItemDto, KnowledgeSourceType } from "@maple/shared";

import type { ToolTraceItem } from "./chat-model";

/**
 * 知识库引用：knowledge.search 命中后，把出处摆在回答下面。
 *
 * 数据来自工具轨迹的结构化 payload（直播 tool.result 事件 / 回放 step.payload 同源），
 * 不解析 resultPreview —— 那是截断到 500 字的审计文本，装不下完整命中列表。
 * 一条回答只出一个引用列表：多轮检索的命中跨轮合并去重，不按调用分组刷屏。
 * 默认折叠成一行摘要（与工具轨迹同一套 details 交互语言）——出处是「想核对时才展开」
 * 的证据，不该在每条回答下面常驻占地方；展开后每条一行「标题 + 来源」，整行可点跳原文。
 */

const SOURCE_META: Record<
  KnowledgeSourceType,
  { label: string; Icon: typeof BookOpenTextIcon }
> = {
  post: { label: "文章", Icon: BookOpenTextIcon },
  journal: { label: "日志", Icon: CalendarDaysIcon },
  note: { label: "便笺", Icon: StickyNoteIcon },
  memory: { label: "记忆", Icon: BrainIcon },
};

/** 按来源去重：命中是块级的，同一篇文章 / 同一天日志只留一条（载荷生成处已去重，这里兜底旧数据） */
function dedupeBySource(items: KnowledgeSearchItemDto[]): KnowledgeSearchItemDto[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = `${item.sourceType}:${item.sourceId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** 从工具轨迹里收集所有引用载荷，聚合成一个列表：多轮检索跨轮去重，不按调用分组 */
export function KnowledgeCitations({ tools }: { tools: ToolTraceItem[] }) {
  const payloads = tools
    .filter((tool) => tool.ok === true && tool.payload?.kind === "knowledge-citations")
    .map((tool) => tool.payload as KnowledgeCitationsPayload);
  if (payloads.length === 0) return null;

  const items = dedupeBySource(payloads.flatMap((payload) => payload.items));
  if (items.length === 0) return null;

  // 只要有一轮走了语义就不标降级；全部降级时才如实标「按字面匹配」
  const allKeyword = payloads.every((payload) => payload.mode === "keyword");
  const degradedReason = payloads.find((payload) => payload.degradedReason)?.degradedReason;

  return (
    <details className="group/citations rounded-[var(--radius-lg)] border border-border/60 bg-card/40">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none [&::-webkit-details-marker]:hidden">
        <QuoteIcon className="size-3.5 shrink-0" aria-hidden />
        <span>知识库引用</span>
        <span className="rounded-full bg-muted/70 px-1.5 py-px text-[0.65rem] tabular-nums text-foreground/70">
          {items.length}
        </span>
        {allKeyword && (
          <span
            className="rounded-full border border-border/60 px-1.5 py-px text-[0.65rem]"
            title={degradedReason ?? undefined}
          >
            按字面匹配
          </span>
        )}
        <ChevronRightIcon
          aria-hidden
          className="ml-auto size-3.5 shrink-0 transition-transform duration-[var(--motion-quick)] ease-[var(--ease-maple)] group-open/citations:rotate-90"
        />
      </summary>

      <ul className="flex flex-col gap-0.5 border-t border-border/60 px-2 py-1.5">
        {items.map((item) => {
          const meta = SOURCE_META[item.sourceType];
          return (
            <li key={`${item.sourceType}-${item.sourceId}`}>
              <Link
                href={item.url}
                className="group/citation flex items-center gap-2 rounded-[var(--radius-md)] px-2 py-1.5 transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <meta.Icon
                  className="size-3.5 shrink-0 text-muted-foreground transition-colors group-hover/citation:text-foreground"
                  aria-hidden
                />
                <span className="min-w-0 flex-1 truncate text-sm text-foreground/85 transition-colors group-hover/citation:text-foreground">
                  {item.title}
                </span>
                <span className="shrink-0 rounded bg-muted/60 px-1.5 py-px text-[0.6rem] text-muted-foreground">
                  {meta.label}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </details>
  );
}
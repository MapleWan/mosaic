"use client";

import * as React from "react";
import { CheckIcon, ChevronDownIcon, CopyIcon, FileClockIcon, LoaderIcon, SparklesIcon, XIcon } from "lucide-react";
import { toast } from "sonner";

import { AgentRunStatus } from "./agent-run-status";
import { AgentToolTrace } from "./agent-tool-trace";
import { KnowledgeCitations } from "./knowledge-citations";
import { MarkdownClient } from "@/components/markdown/markdown-client";
import { ProposalCard } from "./proposal-card";
import { ProposalDeck } from "./proposal-deck";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { copyToClipboard } from "@/lib/clipboard";
import { formatDateTime } from "@/lib/format";
import { imageUrl } from "@/components/post/post-card";
import { cn } from "@/lib/utils";
import type { AgentAttachmentDto, AgentProposalResolution, ViewerUserDto } from "@maple/shared";
import type { ChatEntry, ProposalItem, TimelineSegment, ToolTraceItem } from "./chat-model";
import { turnAnchorId } from "./chat-model";

/** 渲染块：正文段原样，连续的工具段合并成一组（外层一条「调用了 N 个工具」折叠条）。 */
type TimelineBlock = { kind: "text"; text: string } | { kind: "tools"; tools: ToolTraceItem[] };

/**
 * 把时间线里相邻的工具段归进同一组。
 *
 * 模型一口气连调四次检索时，屏幕上不应该排四条独立的折叠条 ——
 * 那读起来像四个事件而不是一个动作。分组后交给 AgentToolTrace，
 * 它的外层摘要（默认折叠）与逐条展开刚好是这里要的两层结构。
 */
function groupTimeline(timeline: TimelineSegment[]): TimelineBlock[] {
  const blocks: TimelineBlock[] = [];
  for (const segment of timeline) {
    if (segment.kind === "text") {
      blocks.push({ kind: "text", text: segment.text });
      continue;
    }
    const last = blocks[blocks.length - 1];
    if (last?.kind === "tools") last.tools.push(segment.tool);
    else blocks.push({ kind: "tools", tools: [segment.tool] });
  }
  return blocks;
}

/**
 * 复制一条消息。
 *
 * 复制的是原始文本（markdown 源文）而不是渲染后的 DOM 文本 —— 用户拿去粘贴到别处时，
 * 标题、代码块、列表的结构要还在。按钮在桌面靠 hover 显形降噪，触屏上始终可见。
 */
function CopyMessageButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = React.useState(false);
  const timerRef = React.useRef<number | null>(null);

  React.useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  const copy = async () => {
    const ok = await copyToClipboard(text);
    if (!ok) {
      toast.error("复制失败，请手动选中文字");
      return;
    }
    setCopied(true);
    toast.success("已复制");
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      onClick={() => void copy()}
      aria-label={label}
      title={label}
      className={cn(
        "h-6 gap-1 rounded-full px-2 text-[0.65rem] text-muted-foreground",
        "opacity-0 transition-opacity duration-[var(--motion-quick)] ease-[var(--ease-maple)]",
        "group-hover:opacity-100 focus-visible:opacity-100 max-sm:opacity-100",
      )}
    >
      {copied ? (
        <CheckIcon className="size-3 text-primary" aria-hidden />
      ) : (
        <CopyIcon className="size-3" aria-hidden />
      )}
      {copied ? "已复制" : "复制"}
    </Button>
  );
}

/**
 * 提问附图：缩略图条 + 点开弹窗看大图。
 *
 * 不在新标签页里裸开：聊天里最常见的动作是「放大看一眼」，跳走会丢掉当前会话的
 * 滚动位置；真要看原图时弹窗里单给一个入口。
 */
function AttachmentStrip({
  attachments,
  compact,
}: {
  attachments: AgentAttachmentDto[];
  compact: boolean;
}) {
  const [active, setActive] = React.useState<AgentAttachmentDto | null>(null);

  return (
    <>
      <div className="flex max-w-[88%] flex-wrap justify-end gap-1.5">
        {attachments.map((attachment, index) => (
          <button
            key={attachment.id}
            type="button"
            onClick={() => setActive(attachment)}
            aria-label={`预览附图 ${index + 1}`}
            title="点击查看大图"
            className={cn(
              "block cursor-zoom-in overflow-hidden rounded-[var(--radius-md)] border border-border/60 bg-card/60 transition-colors",
              "hover:border-primary/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none",
            )}
          >
            {/* 图片是用户自己发的，不进 next/image 域名白名单；lazy 避免长会话一次解多张 */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={attachment.thumbUrl}
              alt="提问附图"
              width={attachment.width}
              height={attachment.height}
              loading="lazy"
              className={cn(
                // 保持完整画面：截图里的字不能被裁掉，等比缩到可点的大小
                "max-h-40 w-auto max-w-[12rem] object-contain",
                compact && "max-h-28",
              )}
            />
          </button>
        ))}
      </div>

      <Dialog
        open={active !== null}
        onOpenChange={(open) => {
          if (!open) setActive(null);
        }}
      >
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>提问附图</DialogTitle>
            <DialogDescription>
              {active ? `${active.width}×${active.height}` : ""}
            </DialogDescription>
          </DialogHeader>
          {active && (
            <div className="overflow-hidden rounded-[var(--radius-lg)] border border-border/70 bg-muted/40">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={active.url}
                alt="提问附图大图"
                className="mx-auto max-h-[68vh] w-auto max-w-full object-contain"
              />
            </div>
          )}
          <DialogFooter>
            {active && (
              <Button asChild variant="outline" size="sm" className="rounded-full">
                <a href={active.url} target="_blank" rel="noreferrer">
                  在新窗口打开原图
                </a>
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * 气泡时间戳：当天只显到秒，跨天补上日期（会话经常隔夜）。
 *
 * 走 lib/format 的 Asia/Shanghai 口径：RSC 容器按 UTC 跑，隐式本地时区会让
 * 服务端首帧与水合结果不一致。
 */
function chatTimeLabel(iso: string): string {
  const day = formatDateTime(iso, "yyyy-MM-dd");
  const today = formatDateTime(new Date(), "yyyy-MM-dd");
  return day === today
    ? formatDateTime(iso, "HH:mm:ss")
    : formatDateTime(iso, "M月d日 HH:mm:ss");
}

/**
 * 提问气泡（含长文折叠）：长问题先收几行，框底贴一条等宽的开关条点开全文。
 *
 * 用户贴进来的可能是几千字的原文，整段铺开会把一屏对话撑得只剩这一条；
 * 是否溢出用「全文 scrollHeight vs 整行裁切高」实测，短问题不会多出一点交互。
 * 收起用整行倍数的 max-height 裁切而非 line-clamp：不带省略号、不切半行字；
 * 展开/收起在「裁切高度 ↔ 点开瞬间实测的全文高度」之间过渡 max-height，
 * 是平滑抽拉而非跳变（overflow-hidden 两态都在，过渡中途才裁得住）。
 * 开关条与气泡等宽、无缝接在框底，两层背景交叉淡入：
 * 收起态是顶色同气泡（accent 70%）向下洇开的阴影 + 向下尖角；
 * 展开态是同色实底脚栏 + 向上尖角（不画分隔横线，脚栏与气泡浑然一体），
 * 箭头不再悬空。
 */
function UserBubble({ text, compact }: { text: string; compact: boolean }) {
  const [expanded, setExpanded] = React.useState(false);
  const [overflowing, setOverflowing] = React.useState(false);
  /** 展开态 max-height 的终点（px）：点开瞬间在裁切态量全文高，过渡才有确定目标 */
  const [fullPx, setFullPx] = React.useState<number | null>(null);
  const textRef = React.useRef<HTMLParagraphElement | null>(null);

  // 溢出判定用「全文高 vs 整行裁切高」：scrollHeight 恒为全文高，裁切高由
  // computed line-height × 行数反推。不能比 clientHeight——收/放过渡中途它是
  // 中间值，收起瞬间量会误判成没溢出，开关条连同阴影就整个消失了
  const measure = React.useCallback(() => {
    const node = textRef.current;
    if (!node) return;
    if (expanded) {
      // 展开态跟随换行重排（窗口缩放、字体落地）：max-height 是定值 px，
      // 不跟的话重排后要么裁掉尾行、要么留一段空白
      setFullPx(node.scrollHeight);
      return;
    }
    const lineHeight = parseFloat(getComputedStyle(node).lineHeight);
    setOverflowing(node.scrollHeight > lineHeight * (compact ? 4 : 6) + 4);
  }, [expanded, compact]);

  // 状态翻转与尺寸变化（换行重排、过渡中间帧）都重测：ResizeObserver 两态常驻，
  // 收起后裁切标记不会丢，开关条一直在
  React.useEffect(() => {
    measure();
    const node = textRef.current;
    if (!node) return;
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    return () => ro.disconnect();
  }, [measure, text]);

  const showToggle = overflowing || expanded;

  function toggle() {
    if (!expanded) {
      const node = textRef.current;
      // 裁切态的 scrollHeight 就是全文高：先落终点再翻状态，max-height 才有得过渡
      if (node) setFullPx(node.scrollHeight);
    }
    setExpanded(!expanded);
  }

  return (
    /* 气泡与开关条共用一个限宽的竖列：列宽 = 气泡宽（收缩到内容），
       开关条 w-full 即与气泡等宽 */
    <div className="flex max-w-[88%] flex-col">
      <div
        className={cn(
          "rounded-[var(--radius-lg)] bg-accent/70 px-3.5 py-2 text-sm leading-relaxed break-words text-accent-foreground",
          "transition-[border-radius] duration-[var(--motion-slow)] ease-[var(--ease-maple)] motion-reduce:transition-none",
          // 有开关条时底缘收平，让条子无缝接在气泡下；气泡尾巴挪到条上
          showToggle ? "rounded-b-none" : "rounded-br-sm",
          compact && "text-[0.82rem]",
        )}
      >
        {/* 收起态始终带裁切：不裁就测不出溢出（max-height 下 scrollHeight 仍是全文高）。
            leading-relaxed = 1.625，6 行 = 9.75em / 4 行 = 6.5em，恰好整行边界，
            不带省略号也不切半行字；短文本裁不到，视觉无差异 */}
        <p
          ref={textRef}
          style={expanded && fullPx !== null ? { maxHeight: `${fullPx}px` } : undefined}
          className={cn(
            "w-full overflow-hidden whitespace-pre-wrap break-words",
            "transition-[max-height] duration-[var(--motion-slow)] ease-[var(--ease-maple)] motion-reduce:transition-none",
            !expanded && (compact ? "max-h-[6.5em]" : "max-h-[9.75em]"),
          )}
        >
          {text}
        </p>
      </div>
      {showToggle && (
        <button
          type="button"
          onClick={toggle}
          aria-expanded={expanded}
          title={expanded ? "收起提问" : "展开提问"}
          className="group relative grid h-8 w-full animate-in fade-in-0 place-items-center overflow-hidden rounded-b-[var(--radius-lg)] rounded-br-sm text-accent-foreground/70 duration-[var(--motion-standard)] ease-[var(--ease-maple)] transition-colors hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {/* 收起态阴影：顶色与气泡 bg-accent/70 同口径（sRGB 混色，项目约定），
              向下渐隐到透明，像气泡底缘洇出的一段影子；展开态淡出 */}
          <span
            aria-hidden
            className={cn(
              "pointer-events-none absolute inset-0 bg-[linear-gradient(to_bottom,color-mix(in_srgb,var(--accent)_70%,transparent),transparent)] transition-opacity duration-[var(--motion-standard)] ease-[var(--ease-maple)] motion-reduce:transition-none",
              expanded ? "opacity-0" : "opacity-100",
            )}
          />
          {/* 展开态脚栏：与气泡同色实底（不画分隔横线，接痕由箭头 + 文字自己说明），
              给向上箭头一个「家」，不再是一枚悬空的裸箭头；收起态淡出 */}
          <span
            aria-hidden
            className={cn(
              "pointer-events-none absolute inset-0 bg-accent/70 transition-opacity duration-[var(--motion-standard)] ease-[var(--ease-maple)] motion-reduce:transition-none",
              expanded ? "opacity-100" : "opacity-0",
            )}
          />
          <span className="relative inline-flex items-center gap-1">
            <ChevronDownIcon
              aria-hidden
              className={cn(
                "size-4 transition-transform duration-[var(--motion-standard)] ease-[var(--ease-maple)] motion-reduce:transition-none",
                expanded
                  ? "rotate-180 group-hover:-translate-y-0.5"
                  : "group-hover:translate-y-0.5",
              )}
            />
            <span className="text-[0.7rem]">{expanded ? "收起" : "展开"}</span>
          </span>
        </button>
      )}
    </div>
  );
}

/**
 * 一条对话气泡。
 *
 * 用户消息按纯文本渲染（那是用户自己写的话，不该被当成 Markdown 执行样式），
 * 助手正文走客户端 Markdown 管线 + `.prose-journal` 紧凑变体：聊天气泡嵌在卡片里，
 * 用阅读页的 1.0625rem / 行高 1.8 会散得像半篇空文章。
 */
export function AgentMessage({
  entry,
  compact = false,
  animateIn = false,
  agentTitle,
  self,
  cancelling,
  onCancel,
  onProposalDecision,
  proposalBusy,
  focusedProposalId,
}: {
  entry: ChatEntry;
  compact?: boolean;
  /** 仅限本轮新出现的条目：历史回放不做入场动画，避免刷新时整列重播 */
  animateIn?: boolean;
  /** 目录里的智能体标题，用于补齐历史回放里没有 agent.started 的情况 */
  agentTitle?: string;
  /** 当前用户：提问气泡的昵称 + 头像抬头；拿不到时整行不渲染 */
  self?: ViewerUserDto | null;
  cancelling: boolean;
  onCancel: () => void;
  onProposalDecision: (
    proposalId: string,
    action: "approve" | "reject",
    resolution?: AgentProposalResolution,
  ) => void;
  proposalBusy: string | null;
  /** 「去处理」定位到的提案：透传给堆叠卡把队列翻到那一张 */
  focusedProposalId?: string | null;
}) {
  if (entry.kind === "notice") {
    const icon =
      entry.tone === "success" ? (
        <CheckIcon className="size-3" aria-hidden />
      ) : entry.tone === "error" ? (
        <XIcon className="size-3" aria-hidden />
      ) : (
        <FileClockIcon className="size-3" aria-hidden />
      );

    return (
      <li className={cn("flex justify-center", animateIn && "agent-entry-in")}>
        <p
          role="status"
          className={cn(
            "inline-flex max-w-[92%] items-start gap-1.5 rounded-[var(--radius-lg)] border px-3 py-1.5 text-[0.7rem] leading-relaxed",
            entry.tone === "success" &&
              "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
            entry.tone === "error" && "border-destructive/30 bg-destructive/5 text-destructive",
            entry.tone === "muted" && "border-border/70 bg-muted/40 text-muted-foreground",
          )}
        >
          <span className="mt-0.5 shrink-0">{icon}</span>
          <span className="break-words">{entry.text}</span>
        </p>
      </li>
    );
  }

  if (entry.kind === "user") {
    const selfName = self?.displayName?.trim() || self?.username || "";
    return (
      <li
        id={turnAnchorId(entry.id)}
        className={cn("group flex flex-col items-end gap-1", animateIn && "agent-entry-in")}
      >
        {/* 与助手侧对称的抬头：镜像排列（时间在昵称前、头像在右），
            与助手抬头同位同格式，不再孤零零挂在气泡下方 */}
        {(selfName || self?.avatarImageId || entry.createdAt) && (
          <div className="flex min-h-6 items-center gap-1.5 text-xs text-muted-foreground">
            {entry.createdAt && (
              <time
                dateTime={entry.createdAt}
                className="text-[0.65rem] tabular-nums text-muted-foreground/80"
              >
                {chatTimeLabel(entry.createdAt)}
              </time>
            )}
            {selfName && <span className="max-w-[12rem] truncate">{selfName}</span>}
            <span
              aria-hidden
              className="grid size-5 shrink-0 place-items-center overflow-hidden rounded-full border border-border/70 bg-card/70 text-[0.6rem] font-medium text-foreground"
            >
              {self?.avatarImageId ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={imageUrl(self.avatarImageId)}
                  alt=""
                  width={20}
                  height={20}
                  loading="lazy"
                  className="size-full object-cover"
                />
              ) : (
                (self?.username ?? "M").slice(0, 1).toUpperCase()
              )}
            </span>
          </div>
        )}
        {entry.attachments.length > 0 && (
          <AttachmentStrip attachments={entry.attachments} compact={compact} />
        )}
        {entry.text.trim() && <UserBubble text={entry.text} compact={compact} />}
        {entry.text.trim() && <CopyMessageButton text={entry.text} label="复制这条问题" />}
      </li>
    );
  }

  const running = entry.state === "running";
  const hasSettleText = entry.settleText.trim().length > 0;
  // 复制的是整条回答：审批前正文 + 审批后总结，与阅读顺序一致
  const copyText = [entry.text, entry.settleText]
    .map((part) => part.trim())
    .filter(Boolean)
    .join("\n\n");
  // 流式途中一个字都还没到时不渲染空气泡，否则会闪出一个只有状态条的空壳
  const showBody =
    entry.timeline.length > 0 ||
    hasSettleText ||
    entry.settleTools.length > 0 ||
    entry.proposals.length > 0;

  return (
    <li className={cn("group flex flex-col gap-2", animateIn && "agent-entry-in")}>
      <div className="flex min-h-6 items-center gap-1.5 text-xs text-muted-foreground">
        <span
          aria-hidden
          className="grid size-5 shrink-0 place-items-center rounded-full bg-primary/12 text-primary"
        >
          <SparklesIcon className="size-3" />
        </span>
        <span>{entry.agentTitle ?? agentTitle ?? "智能体"}</span>
        {entry.createdAt && (
          <time
            dateTime={entry.createdAt}
            className="text-[0.65rem] tabular-nums text-muted-foreground/80"
          >
            {chatTimeLabel(entry.createdAt)}
          </time>
        )}
      </div>

      {showBody && (
        <div className="flex flex-col gap-2.5">
          {/* 按事件到达顺序交错渲染：说一段 → 查一次 → 再说一段，
              屏幕顺序与实际发生顺序一致；直播与回放（steps 重建）同一条时间线。
              相邻工具合并成一条「调用了 N 个工具」折叠组，不排一列独立条 */}
          {entry.timeline.length > 0 ? (
            groupTimeline(entry.timeline).map((block, index) =>
              block.kind === "text" ? (
                <MarkdownClient
                  key={`text-${index}`}
                  content={block.text}
                  className="prose-journal"
                />
              ) : (
                <AgentToolTrace key={block.tools[0]!.callId} tools={block.tools} />
              ),
            )
          ) : running ? (
            <p className="text-sm text-muted-foreground">正在组织回答…</p>
          ) : null}

          {/* 引用卡聚在时间线之后、提案之前：它是整条回答的证据，不按调用拆散 */}
          <KnowledgeCitations tools={[...entry.tools, ...entry.settleTools]} />

          {entry.artifacts.map((summary, index) => (
            <p key={index} className="text-xs text-muted-foreground">
              产物：{summary}
            </p>
          ))}

          {entry.proposals.length >= 2 ? (
            /* 同一条消息里多个提案走堆叠队列；单条仍用平铺卡片，避免只有一张时假装有「层」 */
            <ProposalDeck
              proposals={entry.proposals}
              proposalBusy={proposalBusy}
              onApprove={(id, resolution) => onProposalDecision(id, "approve", resolution)}
              onReject={(id) => onProposalDecision(id, "reject")}
              focusedProposalId={focusedProposalId}
            />
          ) : (
            entry.proposals.map((proposal: ProposalItem) => (
              <div key={proposal.id} id={`agent-proposal-${proposal.id}`} className="scroll-mt-24">
                <ProposalCard
                  proposal={proposal}
                  busy={proposalBusy === proposal.id}
                  onApprove={(id, resolution) => onProposalDecision(id, "approve", resolution)}
                  onReject={(id) => onProposalDecision(id, "reject")}
                />
              </div>
            ))
          )}

          {/* 审批后的总结落在提案之后：它是用户点完批准 / 拒绝才发生的事；
              总结轮自己调的工具也在这里（settleTools），不混进主时间线；
              总结轮在跑但一个字还没时补一个 loading 占位，与正文区的「正在组织回答…」同款 */}
          <AgentToolTrace tools={entry.settleTools} />
          {hasSettleText ? (
            <MarkdownClient content={entry.settleText} className="prose-journal" />
          ) : entry.settling ? (
            <p
              role="status"
              className="inline-flex items-center gap-1.5 text-sm text-muted-foreground"
            >
              <LoaderIcon className="size-3.5 animate-spin" aria-hidden />
              正在总结执行结果…
            </p>
          ) : null}

          {/* 取消也会带一句 errorMessage，但那不是故障；只有真失败才值得红框 */}
          {entry.state === "failed" && entry.failure && (
            <p className="rounded-[var(--radius-lg)] border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
              {entry.failure}
            </p>
          )}
        </div>
      )}

      {/* 复制跟在运行状态后面：先看这一轮跑了多久，再决定要不要拿走这段文字 */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <AgentRunStatus
          state={entry.state}
          usage={entry.usage}
          cancelling={cancelling}
          onCancel={onCancel}
        />
        {copyText.length > 0 && (
          <CopyMessageButton text={copyText} label="复制回答" />
        )}
      </div>
    </li>
  );
}

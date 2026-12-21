"use client";

import * as React from "react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ImagePlusIcon,
  LoaderIcon,
  SquareIcon,
  SparklesIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";

import { AgentMessage } from "./agent-message";
import { AgentModelPicker } from "./agent-model-picker";
import { agentSessions } from "./agent-session-store";
import { AGENT_TURN_NAV_MIN_TURNS, AgentTurnNavigator } from "./agent-turn-navigator";
import { collectTurns, historyToEntries, type ChatEntry } from "./chat-model";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { AgentImageError, compressAgentImage, pickImageFiles, type DraftImage } from "@/lib/agent-image";
import { describePageContext } from "@/lib/page-context";
import { cn } from "@/lib/utils";
import {
  AGENT_LIMITS,
  type AgentCatalogDto,
  type AgentConversationDetailDto,
  type AgentPageContext,
  type AgentProposalResolution,
  type AgentToolItemDto,
  type LlmModelConfigDto,
  type ViewerUserDto,
} from "@maple/shared";

/** 首屏建议问：都落在本期真实存在的能力上（只读 journal.getToday），不许诺做不到的事 */
const SUGGESTIONS = [
  "我今天记了什么？",
  "把今天的待办按时间给我排个顺序",
  "今天有打卡吗？",
];

/** 输入长度提示的触发线：留出余量，别等到了上限才开始告诉用户 */
const LENGTH_HINT_RATIO = 0.85;

export type AgentChatProps = {
  variant?: "page" | "compact";
  /**
   * 会话流仓库里的键：`conv:<id>` 或宿主的草稿键。
   *
   * 连接与消息状态都在仓库里，组件只是订阅者 —— 换会话 / 收起浮层只是卸载视图，
   * 不会 abort 正在跑的那一轮（并行对话靠的就是这条边界）。
   */
  sessionKey: string;
  /** 历史回放：只在会话第一次挂载时用来铺底，后台跑过的会话不会被它覆盖 */
  detail?: AgentConversationDetailDto | null;
  /** 目录：用来补历史气泡的智能体标题，以及展示长度上限 */
  catalog?: AgentCatalogDto | null;
  /** 当前用户：提问气泡的昵称 + 头像抬头（宿主从 viewer 拿） */
  self?: ViewerUserDto | null;
  /** 本轮使用的模型配置；null = 跟随服务端默认模型 */
  modelConfigId?: string | null;
  /** 可选的模型列表与切换回调：给了就把选择器摆在发送按钮旁，不给则输入区不出现这个控件 */
  models?: LlmModelConfigDto[];
  onModelChange?: (id: string | null) => void;
  /** 本轮服务端返回了新的 conversationId（首次提问自动建会话） */
  onConversationChange?: (conversationId: string) => void;
  /** 一轮跑完（成功 / 失败 / 取消都算），页面用来刷会话列表与用量 */
  onRunSettled?: () => void;
  /** 服务端判定不可用（多半是没配模型）时的说明，输入框照旧可用 */
  unavailableReason?: string | null;
  /**
   * 「就当前页面提问」：宿主从路由解析出的页面标识（见 lib/page-context）。
   * 给了就在输入区挂一枚 chip，发送时随消息带上；用户可以点 chip 上的 X 单独卸掉，
   * 换页（标识变化）后 chip 自动回来。
   */
  pageContext?: AgentPageContext | null;
  className?: string;
};

/**
 * 对话视图：只负责渲染与输入，流式连接与消息状态由 `agent-session-store` 持有。
 *
 * `/agents` 工作台与右下角浮层共用它 —— 两种容器只差尺寸与建议问，流式逻辑必须只有一份，
 * 否则以后改事件处理要改两处，迟早出现「页面能聊、浮层不能聊」。
 */
export function AgentChat({
  variant = "page",
  sessionKey,
  detail = null,
  catalog = null,
  self = null,
  modelConfigId = null,
  models = [],
  onModelChange,
  onConversationChange,
  onRunSettled,
  unavailableReason = null,
  pageContext = null,
  className,
}: AgentChatProps) {
  const compact = variant === "compact";
  const maxMessageLength = catalog?.limits.maxMessageLength ?? 8_000;

  /**
   * 气泡标题按「这条 run 是谁跑的」来查，而不是拿目录里的第一个可用项。
   *
   * 子智能体（journal-keeper）接手后，直播流里有 agent.started 事件带着标题；
   * 历史回放没有这个事件，只能从 run.steps 里反推 agentKey 再回目录查 ——
   * 查不到时宁可显示通用称谓，也不要把子智能体的活儿标成「主智能体」。
   */
  const agentTitles = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const item of catalog?.items ?? []) map.set(item.key, item.title);
    return map;
  }, [catalog]);
  const fallbackAgentTitle = agentTitles.get("assistant");
  const titleFor = React.useCallback(
    (entry: ChatEntry): string | undefined => {
      if (entry.kind !== "assistant") return undefined;
      if (entry.agentKey) return agentTitles.get(entry.agentKey);
      return fallbackAgentTitle;
    },
    [agentTitles, fallbackAgentTitle],
  );

  // 历史铺底：幂等、只铺一次；放渲染期是为了首帧直接有内容，不闪一下空会话
  React.useMemo(() => {
    agentSessions.ensure(sessionKey, () => (detail ? historyToEntries(detail.runs) : []));
  }, [sessionKey, detail]);

  const subscribe = React.useCallback(
    (listener: () => void) => agentSessions.subscribe(sessionKey, listener),
    [sessionKey],
  );
  const readSnapshot = React.useCallback(
    () => agentSessions.getSnapshot(sessionKey),
    [sessionKey],
  );
  const { entries, running, cancelling, proposalBusy } = React.useSyncExternalStore(
    subscribe,
    readSnapshot,
    readSnapshot,
  );

  /**
   * 会话里还有待确认的写操作时，锁住发送通道。
   *
   * 与服务端 `assertNoPendingProposal` 同口径：按「未过期的 pending」算。
   * 过期提案如果也拦，用户会永远发不出下一句，只能刷新页面。
   * 发送按钮、Enter、建议问都走同一个 send，所以拦在那里就够了。
   */
  const pendingProposal = React.useMemo(() => {
    for (const entry of entries) {
      if (entry.kind !== "assistant") continue;
      for (const proposal of entry.proposals) {
        if (proposal.status !== "pending") continue;
        if (proposal.expiresAt && Date.parse(proposal.expiresAt) <= Date.now()) continue;
        return proposal;
      }
    }
    return null;
  }, [entries]);

  /** 每一轮的提问摘要：右侧定位条的数据源（长会话里靠它跳回某一句问题） */
  const turns = React.useMemo(() => collectTurns(entries), [entries]);
  const showTurnNav = !compact && turns.length >= AGENT_TURN_NAV_MIN_TURNS;

  const [draft, setDraft] = React.useState("");
  /**
   * 待发送的图片：已压缩的 data URL。
   *
   * 不先传到图片库再引用 id：图片库的图默认 private，外部模型端点抓不到地址，
   * 只能把字节随消息内联过去；图片库那份由服务端在开跑前落库，仅供回放。
   */
  const [images, setImages] = React.useState<DraftImage[]>([]);
  /** 正在压缩的张数：压缩没完不许发，否则会漏图 */
  const [preparing, setPreparing] = React.useState(0);
  const fileRef = React.useRef<HTMLInputElement | null>(null);
  /** 往上翻历史时给一个「回到最新」入口；不是常驻按钮，只在用户真的翻走时出现 */
  const [showJump, setShowJump] = React.useState(false);

  /**
   * 页面上下文 chip 的局部开关：记住用户卸掉的那一枚的标识。
   * 用序列化 key 对比而不是布尔量：换页后 pageContext 变了，chip 自动回来；
   * 同一页里卸掉就尊重卸掉，不必每轮确认。
   */
  const [dismissedContextKey, setDismissedContextKey] = React.useState<string | null>(null);
  const contextKey = pageContext ? JSON.stringify(pageContext) : null;
  const effectiveContext =
    contextKey && contextKey !== dismissedContextKey ? pageContext : null;

  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  /** 内容容器：观察它的高度变化，内容一长高就把视图拉回底部 */
  const contentRef = React.useRef<HTMLDivElement | null>(null);
  const stickRef = React.useRef(true);
  /**
   * 挂载时已有的条目不做入场动画：
   * 刷新 / 切回会话时整列重播淡入，看起来像页面在抖，也会打断阅读位置。
   */
  const seenIdsRef = React.useRef<Set<string> | null>(null);
  if (seenIdsRef.current === null) {
    seenIdsRef.current = new Set(entries.map((entry) => entry.id));
  }
  React.useEffect(() => {
    const seen = seenIdsRef.current;
    if (!seen) return;
    for (const entry of entries) seen.add(entry.id);
  }, [entries]);

  // 用户在往上翻的时候不要强行把他拽回底部
  const onScroll = React.useCallback(() => {
    const node = scrollRef.current;
    if (!node) return;
    const stuck = node.scrollHeight - node.scrollTop - node.clientHeight < 80;
    stickRef.current = stuck;
    setShowJump((prev) => {
      const next = !stuck && node.scrollHeight > node.clientHeight + 160;
      return prev === next ? prev : next;
    });
  }, []);

  // 挂载即回到底部：切换会话、或从后台流切回来时，用户要先看到最新一条
  React.useEffect(() => {
    stickRef.current = true;
    const node = scrollRef.current;
    if (!node) return;
    node.scrollTop = node.scrollHeight;
    // 首帧布局完内容还会再长一截，补一次
    const frame = requestAnimationFrame(() => {
      node.scrollTop = node.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  React.useEffect(() => {
    const node = scrollRef.current;
    if (!node || !stickRef.current) return;
    const frame = requestAnimationFrame(() => {
      node.scrollTop = node.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, [entries]);

  /**
   * 跟随滚动：流式 token 只改已有气泡的高度，列表长度不变，光靠 entries 的 effect
   * 会漏掉「内容长高但没新增条目」的情况；代码块高亮、图片解码、字体回流更要晚好几拍。
   * 用 ResizeObserver 盯内容容器本身：只要它在长高、且用户本来就在底部，就补一次滚到底。
   *
   * 用户往上翻（stickRef=false）时一次都不动，避免「想看历史却被不停拽回去」。
   */
  React.useEffect(() => {
    const root = scrollRef.current;
    const content = contentRef.current;
    if (!root || !content) return;
    const follow = () => {
      if (!stickRef.current) return;
      root.scrollTop = root.scrollHeight;
    };
    const observer = new ResizeObserver(follow);
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  const jumpToBottom = React.useCallback(() => {
    const node = scrollRef.current;
    if (!node) return;
    stickRef.current = true;
    setShowJump(false);
    node.scrollTo({ top: node.scrollHeight, behavior: "smooth" });
  }, []);

  /**
   * 定位条跳某一轮之前先松掉「跟随底部」：
   * 否则这一轮还在流式输出时，ResizeObserver 的补底会把刚跳过去的视图拽回最后一条。
   */
  const releaseStick = React.useCallback(() => {
    stickRef.current = false;
  }, []);

  /** 选图 / 粘贴 / 拖放都走这里：压缩完才进待发列表，超额的直接截掉 */
  const addImages = React.useCallback((files: File[]) => {
    if (files.length === 0) return;
    setPreparing((count) => count + files.length);
    void (async () => {
      const ready: DraftImage[] = [];
      for (const file of files) {
        try {
          ready.push(await compressAgentImage(file));
        } catch (error) {
          toast.error(error instanceof AgentImageError ? error.message : "这张图加不进来");
        }
      }
      setImages((current) => [...current, ...ready].slice(0, AGENT_LIMITS.maxAttachments));
      setPreparing((count) => Math.max(0, count - files.length));
    })();
  }, []);

  const intakeFiles = React.useCallback(
    (list: ArrayLike<File> | null) => {
      if (!list) return;
      const room = AGENT_LIMITS.maxAttachments - images.length;
      if (room <= 0) {
        toast.error(`一次最多带 ${AGENT_LIMITS.maxAttachments} 张图`);
        return;
      }
      const picked = pickImageFiles(list, room);
      if (picked.length < Array.from(list).length) {
        toast.error(`一次最多带 ${AGENT_LIMITS.maxAttachments} 张图`);
      }
      addImages(picked);
    },
    [addImages, images.length],
  );

  const send = React.useCallback(
    (text: string, attachments: DraftImage[] = []) => {
      const message = text.trim();
      // 可以只发图不说话；两样都空就没东西可问
      if ((!message && attachments.length === 0) || running) return;
      if (pendingProposal) {
        toast.error("先处理待确认的提案，再继续提问");
        return;
      }
      setDraft("");
      setImages([]);
      stickRef.current = true;
      setShowJump(false);
      void agentSessions.send(sessionKey, message, {
        modelConfigId,
        images: attachments,
        ...(effectiveContext ? { pageContext: effectiveContext } : {}),
        onConversationChange,
        onRunSettled,
      });
    },
    [
      running,
      sessionKey,
      modelConfigId,
      effectiveContext,
      onConversationChange,
      onRunSettled,
      pendingProposal,
    ],
  );

  const stop = React.useCallback(() => {
    void agentSessions.stop(sessionKey);
  }, [sessionKey]);

  const decideProposal = React.useCallback(
    (
      proposalId: string,
      action: "approve" | "reject",
      resolution?: AgentProposalResolution,
    ) => {
      void agentSessions.decideProposal(sessionKey, proposalId, action, resolution);
    },
    [sessionKey],
  );

  /**
   * 「去处理」要定位的提案：pending 提案可能藏在堆叠卡队列后面，
   * 光 scrollIntoView 只能滚到卡组锚点，还得让卡组自己翻到那一张。
   */
  const [focusedProposalId, setFocusedProposalId] = React.useState<string | null>(null);

  /**
   * 提交入口只留一条：Enter 与点发送按钮必须带上同一份待发图片。
   *
   * 之前 Enter 分支调的是 `send(draft)` —— 图片被 `setImages([])` 清掉又没进请求，
   * 用户以为发了图，模型只能回「没有看到图片」。压缩没完也一样，先在提示处拦下。
   */
  const submit = React.useCallback(() => {
    if (preparing > 0) {
      toast.error("图片还在处理，稍等一下再发");
      return;
    }
    send(draft, images);
  }, [draft, images, preparing, send]);

  const onSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    submit();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };

  // 运行中只锁发送通道，输入框留着：用户可以边看回答边打下一句
  const lengthHint = draft.length > maxMessageLength * LENGTH_HINT_RATIO;

  return (
    <div className={cn("relative flex min-h-0 flex-col", className)}>
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className={cn(
          "min-h-0 flex-1 overflow-y-auto",
          compact ? "px-3 py-3" : "py-4 pr-4 pl-4 sm:pr-6 sm:pl-6",
          // 定位条要占住右缘那条沟，否则刻度会压在长句的尾巴上
          showTurnNav && "pr-9 sm:pr-9",
        )}
      >
        <div ref={contentRef}>
          {entries.length === 0 ? (
            <EmptyChat
              compact={compact}
              tools={catalog?.tools ?? []}
              onPick={(text) => send(text)}
              disabled={running}
            />
          ) : (
            <ul className={cn("mx-auto flex w-full flex-col", compact ? "gap-4" : "max-w-4xl gap-6")}>
              {entries.map((entry) => (
                <AgentMessage
                  key={entry.id}
                  entry={entry}
                  compact={compact}
                  animateIn={!seenIdsRef.current?.has(entry.id)}
                  agentTitle={titleFor(entry)}
                  self={self}
                  cancelling={cancelling}
                  onCancel={stop}
                  onProposalDecision={decideProposal}
                  proposalBusy={proposalBusy}
                  focusedProposalId={focusedProposalId}
                />
              ))}
            </ul>
          )}
        </div>
      </div>

      {showTurnNav && (
        <AgentTurnNavigator scrollRef={scrollRef} turns={turns} onBeforeJump={releaseStick} />
      )}

      {showJump && (
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          onClick={jumpToBottom}
          aria-label="回到最新"
          title="回到最新"
          className={cn(
            "absolute z-10 rounded-full bg-card/90 shadow-md backdrop-blur-md",
            // 定位条亮着时按钮往左让开，不要跟刻度叠在一起
            showTurnNav ? "right-9" : "right-4",
            "animate-in fade-in-0 slide-in-from-bottom-2 duration-[var(--motion-quick)] ease-[var(--ease-maple)]",
            compact ? "bottom-[7.5rem]" : "bottom-[8.5rem]",
          )}
        >
          <ArrowDownIcon className="size-3.5" aria-hidden />
        </Button>
      )}

      <form
        onSubmit={onSubmit}
        className={cn("flex flex-col gap-1.5", compact ? "px-3 pt-1 pb-3" : "px-4 pt-2 pb-4 sm:px-6")}
      >
        {pendingProposal && (
          <p className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-amber-500/30 bg-amber-500/5 px-2.5 py-1.5 text-[0.7rem] leading-relaxed text-amber-700 dark:text-amber-300">
            <span>有一条待确认的写操作，先批准或拒绝才能继续提问。</span>
            <button
              type="button"
              onClick={() => {
                setFocusedProposalId(pendingProposal.id);
                document
                  .getElementById(`agent-proposal-${pendingProposal.id}`)
                  ?.scrollIntoView({ behavior: "smooth", block: "center" });
              }}
              className="shrink-0 rounded-full px-2 py-0.5 underline underline-offset-2 transition-colors hover:text-amber-900 dark:hover:text-amber-200"
            >
              去处理
            </button>
          </p>
        )}

        {unavailableReason && (
          <p className="rounded-[var(--radius-md)] border border-destructive/25 bg-destructive/5 px-2.5 py-1.5 text-[0.7rem] leading-relaxed text-destructive">
            {unavailableReason}
          </p>
        )}

        {/* 输入区整体是一块「纸面」：聚焦反馈在容器上，textarea 自己不画框 */}
        <div
          onDragOver={(event) => {
            // 只接管拖图片：拖文字进来仍然交给 textarea 自己处理
            if (event.dataTransfer.types.includes("Files")) event.preventDefault();
          }}
          onDrop={(event) => {
            if (!event.dataTransfer.files.length) return;
            event.preventDefault();
            intakeFiles(event.dataTransfer.files);
          }}
          className={cn(
            "mx-auto flex w-full flex-col rounded-[calc(var(--radius-lg)+0.25rem)] border border-border/70 bg-card/70 shadow-[0_1px_0_0_rgba(0,0,0,0.02)]",
            "transition-[border-color,box-shadow] duration-[var(--motion-standard)] ease-[var(--ease-maple)]",
            "focus-within:border-primary/40 focus-within:shadow-[0_0_0_3px_color-mix(in_srgb,var(--primary)_12%,transparent)]",
            compact ? "max-w-none" : "max-w-4xl",
          )}
        >
          {effectiveContext && contextKey && (
            <div className="flex px-2.5 pt-2">
              {/* 就当前页面提问：让用户看见「这一问会带上哪页」，不想带就卸掉 */}
              <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-primary/30 bg-primary/5 px-2.5 py-1 text-xs text-primary">
                <SparklesIcon className="size-3 shrink-0" aria-hidden />
                <span className="truncate">
                  就当前页面提问：{describePageContext(effectiveContext)}
                </span>
                <button
                  type="button"
                  onClick={() => setDismissedContextKey(contextKey)}
                  aria-label="本次提问不带页面上下文"
                  title="移除页面上下文"
                  className="grid size-4 shrink-0 place-items-center rounded-full text-primary/70 transition-colors hover:text-foreground"
                >
                  <XIcon className="size-3" aria-hidden />
                </button>
              </span>
            </div>
          )}

          {(images.length > 0 || preparing > 0) && (
            <div className="flex flex-wrap gap-1.5 px-2.5 pt-2">
              {images.map((image, index) => (
                <div key={`${image.name ?? "image"}-${index}`} className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={image.dataUrl}
                    alt={`待发送的图片 ${index + 1}`}
                    width={image.width}
                    height={image.height}
                    className="h-16 w-16 rounded-[var(--radius-md)] border border-border/60 object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => setImages((current) => current.filter((_, at) => at !== index))}
                    aria-label="移除这张图"
                    title="移除"
                    className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full border border-border bg-card text-muted-foreground shadow-sm transition-colors hover:text-foreground"
                  >
                    <XIcon className="size-3" aria-hidden />
                  </button>
                </div>
              ))}
              {preparing > 0 && (
                <span className="grid h-16 w-16 place-items-center rounded-[var(--radius-md)] border border-dashed border-border/60 text-muted-foreground">
                  <LoaderIcon className="size-4 animate-spin" aria-hidden />
                </span>
              )}
            </div>
          )}

          <Textarea
            value={draft}
            rows={1}
            maxLength={maxMessageLength}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            onPaste={(event) => {
              // 截图/图片文件粘贴：不拦默认行为，纯文字粘贴照旧
              if (event.clipboardData.files.length > 0) intakeFiles(event.clipboardData.files);
            }}
            placeholder="问点什么…"
            aria-label="给智能体的消息"
            className={cn(
              "max-h-56 min-h-11 resize-none border-0 bg-transparent px-3.5 pt-2.5 pb-1 shadow-none field-sizing-content",
              "text-sm focus-visible:ring-0 dark:bg-transparent",
              compact && "min-h-10 text-[0.85rem]",
            )}
          />
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            multiple
            tabIndex={-1}
            className="sr-only"
            aria-label="选择图片"
            onChange={(event) => {
              intakeFiles(event.target.files);
              // 清空 value：选同一张图两次也要能触发 change
              event.target.value = "";
            }}
          />
          <div className="flex items-center justify-between gap-2 px-2 pt-0.5 pb-1.5">
            <span className="flex min-w-0 items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={() => fileRef.current?.click()}
                disabled={running || images.length >= AGENT_LIMITS.maxAttachments}
                aria-label="添加图片"
                title="添加图片（也可以直接粘贴或拖进来）"
                className="shrink-0 rounded-full text-muted-foreground"
              >
                <ImagePlusIcon className="size-3.5" aria-hidden />
              </Button>
              {/* 「Enter 发送」只在浮层里留一句：全屏对话页的输入框周围已经有空间，
                  再挂一行操作提示只会把底部工具条挤满；发送键的 title 已经写明 */}
              {compact && (
                <span className="truncate pl-0.5 text-[0.65rem] text-muted-foreground">
                  Enter 发送
                </span>
              )}
            </span>
            <span className="flex items-center gap-2">
              {/* 模型选择贴着发送按钮：挑模型是「这一句用谁回答」的动作，
                  放在顶栏离输入太远，放在左侧工具栏又和附图混在一起 */}
              {onModelChange && (
                <AgentModelPicker
                  models={models}
                  value={modelConfigId}
                  onChange={onModelChange}
                  compact
                />
              )}
              {lengthHint && (
                <span className="font-mono text-[0.65rem] text-muted-foreground">
                  {draft.length}/{maxMessageLength}
                </span>
              )}
              {running ? (
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  onClick={stop}
                  disabled={cancelling}
                  aria-label="停止这一轮"
                  title="停止这一轮"
                  className="rounded-full"
                >
                  {cancelling ? (
                    <LoaderIcon className="size-3.5 animate-spin" aria-hidden />
                  ) : (
                    <SquareIcon className="size-3.5" aria-hidden />
                  )}
                </Button>
              ) : (
                <Button
                  type="submit"
                  size="icon-sm"
                  disabled={
                    (!draft.trim() && images.length === 0) ||
                    preparing > 0 ||
                    pendingProposal !== null
                  }
                  aria-label="发送"
                  title={pendingProposal ? "先处理待确认的提案" : "发送"}
                  className="rounded-full"
                >
                  <ArrowUpIcon className="size-3.5" aria-hidden />
                </Button>
              )}
            </span>
          </div>
        </div>

        {!compact && (
          <p className="mx-auto w-full max-w-3xl text-center text-[0.65rem] text-muted-foreground">
            回答由模型生成，重要信息请回原文核对。
          </p>
        )}
      </form>
    </div>
  );
}

/** 空会话：给三条真实可答的建议，比一句「开始对话吧」更容易第一步 */
function EmptyChat({
  compact,
  tools,
  onPick,
  disabled,
}: {
  compact: boolean;
  tools: AgentToolItemDto[];
  onPick: (text: string) => void;
  disabled: boolean;
}) {
  return (
    <div
      className={cn(
        "mx-auto flex w-full flex-col items-center text-center text-sm text-muted-foreground",
        compact ? "gap-3 py-3" : "max-w-xl gap-4 pt-10 pb-6 sm:pt-16",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "grid place-items-center rounded-full bg-primary/10 text-primary",
          compact ? "size-8" : "size-11",
        )}
      >
        <SparklesIcon className={compact ? "size-4" : "size-5"} />
      </span>
      <div className="flex flex-col gap-1">
        <p className={cn("font-medium text-foreground", compact ? "text-sm" : "text-base")}>
          {compact ? "从一个问题开始" : "今天想查点什么？"}
        </p>
        <p className="text-xs leading-relaxed">
          {compact ? "只读你自己的内容，随手问一句。" : "主智能体会读你自己的每日记录与笔记，回答边生成边流出。"}
        </p>
      </div>

      <div className={cn("flex flex-wrap justify-center gap-2", compact ? "gap-1.5" : "mt-1")}>
        {SUGGESTIONS.map((text) => (
          <Button
            key={text}
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            className="rounded-full text-xs"
            onClick={() => onPick(text)}
          >
            {text}
          </Button>
        ))}
      </div>

      {!compact && tools.length > 0 && (
        <div className="mt-2 flex flex-col items-center gap-1.5">
          <p className="text-[0.65rem] tracking-wide text-muted-foreground/80 uppercase">能读到的内容</p>
          <div className="flex flex-wrap justify-center gap-1.5">
            {tools.slice(0, 6).map((tool) => (
              <span
                key={tool.key}
                title={tool.description}
                className="rounded-full border border-border/60 bg-card/60 px-2 py-0.5 text-[0.65rem] text-muted-foreground"
              >
                {tool.title}
              </span>
            ))}
            {tools.length > 6 && (
              <span className="rounded-full border border-dashed border-border/60 px-2 py-0.5 text-[0.65rem] text-muted-foreground">
                还有 {tools.length - 6} 项
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

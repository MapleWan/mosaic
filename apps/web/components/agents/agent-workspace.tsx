"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { PanelLeftIcon } from "lucide-react";

import { AgentChat } from "./agent-chat";
import {
  AgentConversationActions,
  AgentTitleInput,
  useConversationTitleEditor,
} from "./agent-conversation-actions";
import { AgentConversationPanel } from "./agent-conversation-panel";
import { useAgentModelSelection } from "./agent-model-picker";
import { agentSessions } from "./agent-session-store";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { formatNumber } from "@/lib/format";
import type {
  AgentCatalogDto,
  AgentConversationDetailDto,
  AgentConversationListDto,
  AgentUsageDto,
  LlmModelConfigDto,
  ViewerUserDto,
} from "@maple/shared";

/**
 * `/agents` 工作台的客户端外壳：左侧会话栏 + 右侧对话列。
 *
 * 会话 id 仍然走 `?c=`（刷新 / 分享 / 后退都停在同一条会话上），但首屏数据由 RSC 铺，
 * 这里只做三件事：把「新建 / 切换会话」翻译成路由跳转、给侧栏一个即时高亮、
 * 以及把模型选择接到对话内核上。
 */
export type AgentWorkspaceProps = {
  conversationId: string | null;
  detail: AgentConversationDetailDto | null;
  catalog: AgentCatalogDto;
  /** RSC 首屏会话列表（第一页）；面板自己负责搜索与续页 */
  conversations: AgentConversationListDto | null;
  /** 用户已配置的聊天模型；空数组时只显示「默认模型」 */
  models: LlmModelConfigDto[];
  usage: AgentUsageDto | null;
  unavailableReason: string | null;
  /** 当前用户：提问气泡的昵称 + 头像抬头 */
  self?: ViewerUserDto | null;
};

export function AgentWorkspace({
  conversationId,
  detail,
  catalog,
  conversations,
  models,
  usage,
  unavailableReason,
  self = null,
}: AgentWorkspaceProps) {
  const router = useRouter();
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  /**
   * 模型跟着会话走：切到哪条会话就用它自己记住的那个模型。
   *
   * detail.conversation.id 与当前会话对不上时（路由刚切、RSC 还没回来）宁可当没有 ——
   * 先用旧会话的模型渲染再改回来，中间那一帧会让人以为模型被改了。
   */
  const { modelConfigId, select } = useAgentModelSelection(models, {
    conversationId,
    storedModelConfigId:
      detail && detail.conversation.id === conversationId ? detail.modelConfigId : null,
  });

  /**
   * 侧栏高亮的即时值：点了一条会话和 RSC 返回之间隔着一次导航，
   * 等 props 回流再高亮会让点击有一拍「没反应」的迟滞。
   */
  const [liveId, setLiveId] = React.useState<string | null>(conversationId);
  React.useEffect(() => {
    setLiveId(conversationId);
  }, [conversationId]);

  /**
   * 草稿轮次：回到「新会话」时必须换一个 sessionKey。
   * 否则上一条草稿已经拿着会话 id 并且还在后台跑，新草稿会接到它身上。
   */
  const [draftNonce, setDraftNonce] = React.useState(0);
  React.useEffect(() => {
    if (!conversationId) setDraftNonce((nonce) => nonce + 1);
  }, [conversationId]);

  // 页面切走后不再拿旧路由去 refresh（后台那一轮仍会跑完，回来时 RSC 自然是最新的）
  const aliveRef = React.useRef(true);
  React.useEffect(
    () => () => {
      aliveRef.current = false;
    },
    [],
  );

  /**
   * 首次提问时服务端才建会话：把 id 写进路由，让刷新 / 后退 / 分享都停在同一条会话上。
   *
   * 用 router.replace 而不是 history.replaceState：后者绕过了 App Router 的内部状态，
   * 下一次 router.refresh() 还会按「没有 ?c」重新渲染，页头会停在「新会话」。
   * 中途导航会换一次视图，但连接与消息在 agent-session-store 里，流不会断。
   *
   * 用户已经切到别的会话时不能再写：那条草稿是后台在跑，不应把视图和地址拽回去。
   */
  const handleConversationChange = React.useCallback(
    (id: string) => {
      if (typeof window === "undefined") return;
      if (new URLSearchParams(window.location.search).has("c")) return;
      setLiveId(id);
      router.replace(`/agents?c=${encodeURIComponent(id)}`, { scroll: false });
    },
    [router],
  );

  const handleSelect = React.useCallback(
    (id: string | null) => {
      setDrawerOpen(false);
      setLiveId(id);
      // 已经停在新会话上：再点一次「新会话」就是清掉当前草稿重开
      if (!id && conversationId === null) {
        setDraftNonce((nonce) => nonce + 1);
        return;
      }
      router.push(id ? `/agents?c=${encodeURIComponent(id)}` : "/agents");
    },
    [conversationId, router],
  );

  /**
   * 页头标题：默认取服务端那份，用户改过之后先显示本地的，
   * 再让 router.refresh() 把 RSC 的数据也拉齐（侧栏与页头不能各说各话）。
   */
  const [titleOverride, setTitleOverride] = React.useState<string | null>(null);
  React.useEffect(() => {
    setTitleOverride(null);
  }, [conversationId]);

  const serverTitle = detail?.conversation.title?.trim() ?? "";
  const displayTitle = titleOverride ?? serverTitle;
  const title = displayTitle.trim() ? displayTitle : conversationId ? "未命名会话" : "新会话";

  const titleEditor = useConversationTitleEditor({
    conversationId,
    title: serverTitle,
    onSaved: (next) => {
      setTitleOverride(next);
      router.refresh();
    },
  });

  /** 删掉当前会话：内存里的那条流一并掐掉，页面回到「新会话」 */
  const handleDeleteConversation = React.useCallback(() => {
    if (!conversationId) return;
    agentSessions.removeConversation(conversationId);
    router.push("/agents");
  }, [conversationId, router]);

  const sessionKey = conversationId ? `conv:${conversationId}` : `page:draft:${draftNonce}`;

  return (
    <div className="glass-panel flex min-h-0 flex-1 overflow-hidden">
      <aside
        aria-label="会话列表"
        className="hidden w-[18rem] shrink-0 flex-col border-r border-border/60 lg:flex"
      >
        <AgentConversationPanel
          initial={conversations}
          activeId={liveId}
          onSelect={handleSelect}
          surface="card"
        />
      </aside>

      <section aria-label="对话" className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="group flex h-12 shrink-0 items-center gap-2 border-b border-border/60 px-2 sm:px-3">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="lg:hidden"
            onClick={() => setDrawerOpen(true)}
            aria-label="打开会话列表"
            title="会话列表"
          >
            <PanelLeftIcon className="size-4" aria-hidden />
          </Button>

          <div className="relative flex min-w-0 flex-1 items-baseline gap-2">
            {titleEditor.editing ? (
              <AgentTitleInput
                editor={titleEditor}
                className="h-7 min-w-0 max-w-md flex-1 rounded-[var(--radius-sm)] text-[0.82rem]"
              />
            ) : (
              <h1 className="truncate text-[0.82rem] font-medium text-foreground/90" title={title}>
                {title}
              </h1>
            )}
            <span className="hidden shrink-0 text-[0.65rem] text-muted-foreground sm:inline">
              主智能体
            </span>
            {/* 浮在标题区右端：不占标题宽度，悬停 / 聚焦才显形 */}
            {conversationId && !titleEditor.editing && (
              <AgentConversationActions
                editor={titleEditor}
                conversationId={conversationId}
                title={serverTitle}
                runCount={detail?.conversation.runCount}
                onDeleted={handleDeleteConversation}
                className="pointer-events-none absolute top-1/2 right-0 -translate-y-1/2 rounded-[var(--radius-sm)] bg-card/70 p-0.5 opacity-0 backdrop-blur-sm transition-opacity duration-[var(--motion-quick)] group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100"
              />
            )}
          </div>

          {usage && <UsagePill usage={usage} />}
        </header>

        <AgentChat
          key={sessionKey}
          variant="page"
          sessionKey={sessionKey}
          detail={detail}
          catalog={catalog}
          self={self}
          modelConfigId={modelConfigId}
          models={models}
          onModelChange={select}
          unavailableReason={unavailableReason}
          onConversationChange={handleConversationChange}
          onRunSettled={() => {
            if (aliveRef.current) router.refresh();
          }}
          className="min-h-0 flex-1"
        />
      </section>

      <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
        <SheetContent side="left" className="w-[86vw] gap-0 p-0 sm:max-w-[20rem]">
          <SheetHeader className="border-b border-border/60 pr-12">
            <SheetTitle className="text-sm">会话</SheetTitle>
            <SheetDescription className="text-xs">
              按最近提问排序，滚动加载更多。
            </SheetDescription>
          </SheetHeader>
          <AgentConversationPanel
            initial={conversations}
            activeId={liveId}
            onSelect={handleSelect}
            surface="popover"
            className="min-h-0 flex-1"
          />
        </SheetContent>
      </Sheet>
    </div>
  );
}

/**
 * 用量胶囊：只回答「今天还剩多少」，细节收进 tooltip。
 *
 * 不做成独立面板 —— 它属于每轮对话都可能瞟一眼的状态，而不是需要专门切过去看的数据。
 */
function UsagePill({ usage }: { usage: AgentUsageDto }) {
  const percent =
    usage.dailyTokenLimit > 0
      ? Math.min(100, Math.round((usage.totalTokens / usage.dailyTokenLimit) * 100))
      : 0;
  const summary = `今日 ${formatNumber(usage.totalTokens)} / ${formatNumber(usage.dailyTokenLimit)} token`;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          aria-label={`${summary}，剩余 ${formatNumber(usage.remainingTokens)}`}
          className="hidden h-7 cursor-default items-center gap-2 rounded-full border border-border/60 bg-card/60 px-2.5 text-[0.65rem] text-muted-foreground transition-colors duration-[var(--motion-quick)] hover:border-border sm:flex"
        >
          <span className="font-mono tabular-nums">
            {formatNumber(usage.totalTokens)}
            <span className="text-muted-foreground/60">/{formatNumber(usage.dailyTokenLimit)}</span>
          </span>
          <span aria-hidden className="h-1 w-9 overflow-hidden rounded-full bg-muted">
            <span
              className="block h-full rounded-full bg-primary/70 transition-[width] duration-[var(--motion-slow)] ease-[var(--ease-maple)]"
              style={{ width: `${percent}%` }}
            />
          </span>
          {usage.pendingProposals > 0 && (
            <span className="rounded-full bg-primary/15 px-1.5 py-px font-mono text-primary">
              {usage.pendingProposals}
            </span>
          )}
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom" align="end" className="text-xs leading-relaxed">
        <p>{summary}，剩余 {formatNumber(usage.remainingTokens)}</p>
        <p className="text-muted-foreground">
          今日运行 {usage.runs}
          {usage.failedRuns > 0 ? ` · 失败 ${usage.failedRuns}` : ""}
          {usage.pendingProposals > 0 ? ` · 待确认 ${usage.pendingProposals}` : ""}
        </p>
      </TooltipContent>
    </Tooltip>
  );
}

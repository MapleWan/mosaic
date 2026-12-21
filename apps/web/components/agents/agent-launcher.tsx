"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  HistoryIcon,
  LoaderIcon,
  PlusIcon,
  SparklesIcon,
} from "lucide-react";
import { toast } from "sonner";

import { AgentConversationPanel } from "./agent-conversation-panel";
import { useAgentModelSelection } from "./agent-model-picker";
import { agentSessions } from "./agent-session-store";
import { LauncherDockButton } from "@/components/layout/launcher-dock";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { getAgentCatalog, getAgentConversation } from "@/lib/api/agents";
import { ApiClientError, toErrorMessage } from "@/lib/api/client";
import { listLlmModelConfigs } from "@/lib/api/llm-model-configs";
import { derivePageContext } from "@/lib/page-context";
import { cn } from "@/lib/utils";
import type {
  AgentCatalogDto,
  AgentConversationDetailDto,
  LlmModelConfigDto,
  ViewerUserDto,
} from "@maple/shared";

/**
 * 懒加载对话内核：浮层是全站挂载的，不能因为右下角一个按钮就把 MarkdownHooks、
 * shiki 与 SSE 解析一起拖进每一页的首屏 chunk。点开才加载，关闭即卸载（卸载会断流）。
 */
const AgentChat = dynamic(
  () => import("./agent-chat").then((module) => module.AgentChat),
  {
    ssr: false,
    loading: () => (
      <div className="flex flex-1 flex-col gap-3 p-4" aria-hidden>
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    ),
  },
);

/** 上次打开的会话：只存 id，回放内容仍从服务端取（别人的 / 已删的都在取数时自然暴露） */
const LAST_CONVERSATION_KEY = "mosaic.agent.lastConversation";

function readLastConversation(): string | null {
  try {
    return window.localStorage.getItem(LAST_CONVERSATION_KEY);
  } catch {
    return null;
  }
}

function writeLastConversation(id: string | null): void {
  try {
    if (id) window.localStorage.setItem(LAST_CONVERSATION_KEY, id);
    else window.localStorage.removeItem(LAST_CONVERSATION_KEY);
  } catch {
    // 隐私模式写不了，只影响下次打开能否恢复
  }
}

/**
 * 全站悬浮入口：不做成第二个聊天页，只做「随手问一句」。
 *
 * 入口按钮与便笺共用底部居中的快捷坞（见 launcher-dock），点击或按住上滑都能打开；
 * 浮层面板仍对齐页面主体右缘（宽屏居中容器）。
 *
 * 与 `/agents` 共用 AgentChat，会话同样落库，因此这里问完可以在完整页面里接着聊。
 * 浮层自己维护「当前会话」：关掉再打开回到刚才那条，想换会话走「历史」弹窗，
 * 想重新开始走「新会话」—— 三件事都在头部一行里，不额外发明第二套导航。
 * 只在登录且站点开关打开时由 app/layout.tsx 渲染，viewer.user 随 props 传进来
 * 给提问气泡画昵称 + 头像。
 */
export function AgentLauncher({ user = null }: { user?: ViewerUserDto | null }) {
  const [open, setOpen] = React.useState(false);
  /** 打开动画期间临时关掉面板的毛玻璃：大面积 backdrop-filter 逐帧重采样是掉帧主因 */
  const [panelAnimating, setPanelAnimating] = React.useState(false);
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [conversationId, setConversationId] = React.useState<string | null>(null);
  const [detail, setDetail] = React.useState<AgentConversationDetailDto | null>(null);
  const [models, setModels] = React.useState<LlmModelConfigDto[]>([]);
  const [catalog, setCatalog] = React.useState<AgentCatalogDto | null>(null);
  const [switching, setSwitching] = React.useState(false);
  const [unavailableReason, setUnavailableReason] = React.useState<string | null>(null);
  /**
   * 草稿轮次：点「新会话」后换一个 sessionKey，
   * 否则会接上一条已经拿到会话 id、可能还在后台跑的草稿。
   */
  const [draftNonce, setDraftNonce] = React.useState(0);
  const pathname = usePathname();
  /**
   * 查询串：usePathname 不带 ?day= / ?q=，而根布局里用 useSearchParams 会把整页
   * 拖下服务端渲染。这里只在打开浮层 / 路由变化时读一次 location.search：
   * 浮层是非模态的，用户在背后翻页时 pathname 会变，effect 会重新对账。
   */
  const [search, setSearch] = React.useState("");
  React.useEffect(() => {
    if (!open) return;
    setSearch(window.location.search);
  }, [open, pathname]);
  const pageContext = React.useMemo(
    () => derivePageContext(pathname, search),
    [pathname, search],
  );

  const { modelConfigId, select: selectModel } = useAgentModelSelection(models, {
    conversationId,
    // 会话详情还在路上时不当真：用旧会话的模型闪一下不如先按默认算
    storedModelConfigId:
      detail && detail.conversation.id === conversationId ? detail.modelConfigId : null,
  });

  /** 模型 / 目录只拉一次；设置页改完配置下次整页加载就会是新的 */
  const resourcesLoaded = React.useRef(false);
  /** 上次会话只在组件生命周期里恢复一次：用户主动点了「新会话」后不该被再拽回去 */
  const resumeTried = React.useRef(false);
  /** 最新会话 id 的旁路镜像：开合触发的副作用不该把 id 写进依赖（每次提问都会变） */
  const conversationRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    conversationRef.current = conversationId;
  }, [conversationId]);

  const loadConversation = React.useCallback(async (id: string) => {
    // 仓库里已经有这条会话（可能正在后台生成）：直接切过去，不拉旧回放、不闪骨架
    if (agentSessions.has(`conv:${id}`)) {
      setConversationId(id);
      writeLastConversation(id);
      return;
    }
    setSwitching(true);
    try {
      const data = await getAgentConversation(id);
      setConversationId(id);
      setDetail(data);
      writeLastConversation(id);
    } catch (error) {
      // 会话被删了：清掉记录，回到新会话，不给用户一个打不开的空壳
      if (error instanceof ApiClientError && error.isNotFound) {
        writeLastConversation(null);
        setConversationId(null);
        setDetail(null);
        setDraftNonce((nonce) => nonce + 1);
        toast.error("这条会话已经不在了");
      } else {
        toast.error(toErrorMessage(error, "会话加载失败"));
      }
    } finally {
      setSwitching(false);
    }
  }, []);

  React.useEffect(() => {
    if (!open) return;

    if (!resourcesLoaded.current) {
      resourcesLoaded.current = true;
      void Promise.allSettled([listLlmModelConfigs(), getAgentCatalog()]).then(([modelResult, catalogResult]) => {
        if (modelResult.status === "fulfilled") setModels(modelResult.value.items);
        if (catalogResult.status === "fulfilled") {
          const data = catalogResult.value;
          setCatalog(data);
          const anyAvailable = data.items.some((item) => item.available);
          setUnavailableReason(
            anyAvailable
              ? null
              : (data.items.find((item) => item.unavailableReason)?.unavailableReason ??
                  "智能体暂时不可用，请先在「设置 / AI 模型」里配置一个支持工具调用的聊天模型。"),
          );
        }
      });
    }

    // 重开时回到当前会话，并重新拉一次回放：关掉浮层会断流，
    // 这一轮在服务端落成 cancelled/已完成的记录只有再取一次才看得到。
    const current = conversationRef.current;
    if (current) {
      void loadConversation(current);
      return;
    }
    if (!resumeTried.current) {
      resumeTried.current = true;
      const stored = readLastConversation();
      if (stored) void loadConversation(stored);
    }
  }, [open, loadConversation]);

  const handleConversationChange = React.useCallback((id: string) => {
    // 只记账，不抢视图：用户已经切到别的会话时，后台草稿的 id 不该把浮层拽回去
    if (conversationRef.current) return;
    setConversationId(id);
    writeLastConversation(id);
  }, []);

  const startNew = React.useCallback(() => {
    setPickerOpen(false);
    setConversationId(null);
    setDetail(null);
    setDraftNonce((nonce) => nonce + 1);
    writeLastConversation(null);
  }, []);

  const pickConversation = React.useCallback(
    (id: string | null) => {
      setPickerOpen(false);
      if (!id) {
        startNew();
        return;
      }
      if (id === conversationId) return;
      void loadConversation(id);
    },
    [conversationId, loadConversation, startNew],
  );

  /** 顶部/侧边扳钮都统一用右下角 Dock 式缩回（见 globals.css 的 agent-genie-close） */
  const closePanel = React.useCallback(() => {
    setOpen(false);
  }, []);

  const openPanel = React.useCallback(() => {
    setPanelAnimating(true);
    setOpen(true);
  }, []);

  // 动画结束后恢复毛玻璃；用定时器兑底（prefers-reduced-motion 下不会触发 animationend）
  React.useEffect(() => {
    if (!panelAnimating) return;
    const timer = window.setTimeout(() => setPanelAnimating(false), 560);
    return () => window.clearTimeout(timer);
  }, [panelAnimating]);

  // 已经在完整工作台里了，不再挂一个跳到自己的按钮
  if (pathname === "/agents" || pathname.startsWith("/agents/")) return null;

  const fullPageHref = conversationId ? `/agents?c=${encodeURIComponent(conversationId)}` : "/agents";
  const sessionKey = conversationId ? `conv:${conversationId}` : `launcher:draft:${draftNonce}`;

  return (
    <>
      <LauncherDockButton
        aria-label="问智能体"
        label="智能体"
        icon={<SparklesIcon className="size-4 text-primary" aria-hidden />}
        active={open}
        aria-expanded={open}
        /* 面板已打开时再点一次就收起（同顶部向下尖括号 / 左侧折叠钮） */
        onClick={() => (open ? closePanel() : openPanel())}
      />

      <Sheet open={open} onOpenChange={setOpen} modal={false}>
        <SheetContent
          side="right"
          showOverlay={false}
          showCloseButton={false}
          data-animating={panelAnimating || undefined}
          /* 非模态浮窗：不挡背后页面、点外面不关，只认两个收起按钮（及显式跳转链接） */
          onInteractOutside={(event) => event.preventDefault()}
          onPointerDownOutside={(event) => event.preventDefault()}
          onFocusOutside={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => event.preventDefault()}
          className="agent-float-panel gap-0 p-0 data-[side=right]:w-[calc(100vw-1rem)] data-[side=right]:max-sm:rounded-l-[calc(var(--radius-lg)+0.25rem)]"
        >
          {/* 左侧折叠钮：半嵌在面板左侧边框上，点击向后斜下方缩回入口按钮；
              桌面与移动端都保留 */}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={closePanel}
            aria-label="收起智能体面板"
            title="收起智能体面板"
            className={cn(
              "agent-side-handle absolute top-1/2 left-0 z-20 -translate-x-1/2 -translate-y-1/2 rounded-full",
              "flex size-7 bg-transparent text-muted-foreground",
              "hover:bg-transparent hover:text-foreground",
            )}
          >
            <ChevronRightIcon className="size-4" aria-hidden />
          </Button>

          <SheetHeader className="border-b border-border/60">
            <div className="flex items-center justify-between gap-2">
              {/* 窄屏下控件区先收缩，标题永不换行 —— 否则「问智能体」会被挤成一列竖排字 */}
              <SheetTitle className="flex shrink-0 items-center gap-1.5 text-sm whitespace-nowrap">
                <SparklesIcon className="size-4 text-primary" aria-hidden />
                问智能体
              </SheetTitle>

              <div className="flex min-w-0 items-center justify-end gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setPickerOpen(true)}
                  aria-label="历史会话"
                  title="历史会话"
                >
                  <HistoryIcon className="size-3.5" aria-hidden />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={startNew}
                  disabled={!conversationId}
                  aria-label="新会话"
                  title="新会话"
                >
                  <PlusIcon className="size-3.5" aria-hidden />
                </Button>
                {/* 顶部收起钮：与历史 / 新会话同一行、同尺寸对齐；原关闭叉换成向下的尖括号 */}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={closePanel}
                  aria-label="关闭智能体面板"
                  title="关闭智能体面板"
                >
                  <ChevronDownIcon className="size-3.5" aria-hidden />
                </Button>
              </div>
            </div>
            <SheetDescription className="flex flex-wrap items-center gap-x-2 text-xs">
              随手问一句，只读你自己的内容。
              <Link
                href={fullPageHref}
                onClick={closePanel}
                className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline"
              >
                <ExternalLinkIcon className="size-3" aria-hidden />
                在完整页面打开
              </Link>
            </SheetDescription>
          </SheetHeader>

          {open &&
            (switching ? (
              <div className="flex flex-1 flex-col gap-3 p-4" aria-label="正在加载会话" role="status">
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <LoaderIcon className="size-3.5 animate-spin" aria-hidden />
                  正在打开上次的会话…
                </div>
                <Skeleton className="h-4 w-2/5" />
                <Skeleton className="h-14 w-4/5" />
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-10 w-3/5" />
              </div>
            ) : (
              // 关掉浮层只是卸载视图：连接在 agent-session-store 里，
              // 这一轮继续跑完，下次打开同一条会话直接看到完整回答
              <AgentChat
                key={sessionKey}
                variant="compact"
                sessionKey={sessionKey}
                detail={detail}
                catalog={catalog}
                self={user}
                modelConfigId={modelConfigId}
                models={models}
                onModelChange={selectModel}
                unavailableReason={unavailableReason}
                pageContext={pageContext}
                onConversationChange={handleConversationChange}
                className="min-h-0 flex-1"
              />
            ))}
        </SheetContent>
      </Sheet>

      <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <DialogContent className="flex h-[min(34rem,82dvh)] w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-md">
          <DialogHeader className="border-b border-border/60 px-4 py-3 pr-12">
            <DialogTitle className="text-sm">历史会话</DialogTitle>
            <DialogDescription className="text-xs">
              选一条继续聊，或点「新会话」重新开始。
            </DialogDescription>
          </DialogHeader>
          <AgentConversationPanel
            initial={null}
            activeId={conversationId}
            onSelect={pickConversation}
            autoFocusSearch
            surface="popover"
            className="min-h-0 flex-1"
          />
        </DialogContent>
      </Dialog>
    </>
  );
}

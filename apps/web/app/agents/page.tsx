import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CircleAlertIcon, SparklesIcon } from "lucide-react";

import { AgentConversations } from "@/components/agents/agent-conversations";
import { AgentWorkspace } from "@/components/agents/agent-workspace";
import { PageError } from "@/components/layout/page-error";
import { requireUser } from "@/lib/api/admin";
import { attempt } from "@/lib/api/public";
import { apiGet } from "@/lib/api/server";
import { formatNumber } from "@/lib/format";
import type {
  AgentCatalogDto,
  AgentConversationDetailDto,
  AgentConversationListDto,
  AgentUsageDto,
} from "@maple/shared";

export const metadata: Metadata = {
  title: "智能体",
  description: "让主智能体读你自己的每日记录与笔记，问什么答什么。",
  // 私有功能区：不进索引，也不出现在 sitemap
  robots: { index: false, follow: false },
};

/**
 * 智能体工作台（单栏）。
 *
 * 当前会话走 `?c=<conversationId>` 而不是内存态：刷新、分享、后退都停在同一条会话上，
 * 服务端还能直接把历史 runs 铺进首屏，客户端不用二次拉取。
 */
type AgentsPageProps = {
  searchParams: Promise<{ c?: string | string[] }>;
};

export default async function AgentsPage({ searchParams }: AgentsPageProps) {
  const access = await requireUser("/agents");
  if (!access.ok) {
    return (
      <PageError
        error={access.error}
        title="智能体暂时打不开"
        description="身份校验接口不可用（不是未登录），请确认后端服务后重试。"
        retryHref="/agents"
      />
    );
  }

  const [catalogResult, conversationsResult, usageResult] = await Promise.all([
    attempt(apiGet<AgentCatalogDto>("/agents/catalog")),
    attempt(apiGet<AgentConversationListDto>("/agents/conversations")),
    attempt(apiGet<AgentUsageDto>("/agents/usage")),
  ]);

  // 开关关闭时端点本身 404（不泄露功能存在），页面同样当作「这个页面不存在」
  if (catalogResult.ok ? !catalogResult.data.enabled : catalogResult.error.status === 404) {
    notFound();
  }
  if (!catalogResult.ok) {
    return (
      <PageError
        error={catalogResult.error}
        title="智能体暂时打不开"
        description="智能体接口不可用，请确认后端服务后重试。"
        retryHref="/agents"
      />
    );
  }

  const catalog = catalogResult.data;
  const available = catalog.items.filter((item) => item.available);
  const unavailableReason =
    available.length === 0
      ? (catalog.items.find((item) => item.unavailableReason)?.unavailableReason ??
        "智能体暂时不可用，请先在「设置 / AI 模型」里配置一个支持工具调用的聊天模型。")
      : null;

  const { c: cParam } = await searchParams;
  const conversationId = (Array.isArray(cParam) ? cParam[0] : cParam) ?? null;

  // id 形状不对就当没带：地址栏里手填一串乱码不该把整页变成 404
  const activeId =
    conversationId && /^c[a-z0-9]{20,32}$/.test(conversationId) ? conversationId : null;

  // 会话不存在或属于别人（服务端一律 404）才 404；取数失败是基础设施问题，要能重试
  const detailResult = activeId
    ? await attempt(apiGet<AgentConversationDetailDto>(`/agents/conversations/${encodeURIComponent(activeId)}`))
    : null;
  if (detailResult && !detailResult.ok) {
    if (detailResult.error.status === 404) notFound();
    return (
      <PageError
        error={detailResult.error}
        title="这个会话暂时打不开"
        description="会话回放接口不可用，请确认后端服务后重试。"
        retryHref="/agents"
      />
    );
  }
  const detail = detailResult?.ok ? detailResult.data : null;

  const usage = usageResult.ok ? usageResult.data : null;

  return (
    <>
      <header className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <p className="font-mono text-[0.65rem] tracking-[0.24em] text-muted-foreground uppercase">
            Agents / Workspace
          </p>
          <h1 className="mt-2 font-serif text-[2rem] leading-tight font-semibold tracking-tight text-balance sm:text-[2.4rem]">
            智能体
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground text-pretty">
            主智能体只能读你自己的内容，回答边生成边流出。关掉页面或收起浮层就是停止这一轮，
            已经跑完的步骤会留在会话里可以回看。
          </p>
        </div>

        {usage && (
          <dl className="flex shrink-0 items-center gap-4 text-right">
            <div>
              <dt className="text-[0.65rem] tracking-wide text-muted-foreground uppercase">
                今日 token
              </dt>
              <dd className="font-mono text-sm text-foreground/90">
                {formatNumber(usage.totalTokens)}
                <span className="text-muted-foreground">
                  {" / "}
                  {formatNumber(usage.dailyTokenLimit)}
                </span>
              </dd>
            </div>
            <div>
              <dt className="text-[0.65rem] tracking-wide text-muted-foreground uppercase">
                运行
              </dt>
              <dd className="font-mono text-sm text-foreground/90">
                {usage.runs}
                {usage.failedRuns > 0 && (
                  <span className="text-destructive"> · {usage.failedRuns} 失败</span>
                )}
              </dd>
            </div>
            {/* 本期没有写工具，提案数恒为 0；链路接通后这里就是「等你确认」的入口 */}
            {usage.pendingProposals > 0 && (
              <div>
                <dt className="text-[0.65rem] tracking-wide text-muted-foreground uppercase">
                  待确认
                </dt>
                <dd className="font-mono text-sm text-primary">{usage.pendingProposals}</dd>
              </div>
            )}
          </dl>
        )}
      </header>

      <AgentConversations
        items={conversationsResult.ok ? conversationsResult.data.items : []}
        activeId={activeId}
        total={conversationsResult.ok ? conversationsResult.data.total : 0}
      />

      {unavailableReason && (
        <p className="mb-4 flex items-start gap-2 rounded-[var(--radius-lg)] border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          <CircleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{unavailableReason}</span>
        </p>
      )}

      {catalog.tools.length > 0 && (
        <p className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <SparklesIcon className="size-3.5" aria-hidden />
          现在能读：
          {catalog.tools.map((tool) => (
            <span
              key={tool.key}
              title={tool.description}
              className="rounded-full border border-border/60 bg-card/50 px-2 py-0.5"
            >
              {tool.title}
            </span>
          ))}
        </p>
      )}

      <section
        aria-label="对话"
        className="glass-panel flex h-[calc(100dvh-19rem)] min-h-[26rem] flex-col overflow-hidden"
      >
        <AgentWorkspace
          conversationId={activeId}
          detail={detail}
          catalog={catalog}
          unavailableReason={unavailableReason}
        />
      </section>
    </>
  );
}

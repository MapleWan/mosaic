import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { AgentWorkspace } from "@/components/agents/agent-workspace";
import { PageError } from "@/components/layout/page-error";
import { requireUser } from "@/lib/api/admin";
import { attempt } from "@/lib/api/public";
import { apiGet } from "@/lib/api/server";
import type {
  AgentCatalogDto,
  AgentConversationDetailDto,
  AgentConversationListDto,
  AgentUsageDto,
  LlmModelConfigListDto,
} from "@maple/shared";

export const metadata: Metadata = {
  title: "智能体",
  description: "让主智能体读你自己的每日记录与笔记，问什么答什么。",
  // 私有功能区：不进索引，也不出现在 sitemap
  robots: { index: false, follow: false },
};

/**
 * 智能体工作台（双栏对话页）。
 *
 * 当前会话走 `?c=<conversationId>` 而不是内存态：刷新、分享、后退都停在同一条会话上，
 * 服务端还能直接把历史 runs 铺进首屏，客户端不用二次拉取。
 *
 * 页面本身只做取数与形状校验，布局与交互全在 AgentWorkspace 里 ——
 * 侧栏的搜索 / 续页、模型切换、浮层恢复都要在客户端持有状态，
 * 放在 RSC 里只会把「一个输入框」变成整页刷新。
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

  const [catalogResult, conversationsResult, usageResult, modelsResult] = await Promise.all([
    attempt(apiGet<AgentCatalogDto>("/agents/catalog")),
    attempt(apiGet<AgentConversationListDto>("/agents/conversations")),
    attempt(apiGet<AgentUsageDto>("/agents/usage")),
    attempt(apiGet<LlmModelConfigListDto>("/llm-model-configs")),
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
    ? await attempt(
        apiGet<AgentConversationDetailDto>(
          `/agents/conversations/${encodeURIComponent(activeId)}`,
        ),
      )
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

  return (
    <AgentWorkspace
      conversationId={activeId}
      detail={detailResult?.ok ? detailResult.data : null}
      catalog={catalog}
      self={access.viewer.user ?? null}
      conversations={conversationsResult.ok ? conversationsResult.data : null}
      models={modelsResult.ok ? modelsResult.data.items : []}
      usage={usageResult.ok ? usageResult.data : null}
      unavailableReason={unavailableReason}
    />
  );
}

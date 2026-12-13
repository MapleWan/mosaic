"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

import { AgentChat } from "./agent-chat";
import type { AgentCatalogDto, AgentConversationDetailDto } from "@maple/shared";

/**
 * `/agents` 工作台的客户端外壳：只负责把对话内核接回路由。
 *
 * 会话 id 用 `window.history.replaceState` 写进 `?c=`：这是 App Router 里的浅更新，
 * 不会重跑服务端组件。若在这里直接 `router.replace`，页面会带新的 `c` 重渲染，
 * 下面的 `key` 一变 AgentChat 就重挂载 —— 流还没读完就被卸载，卸载又会 abort，
 * 等于「回答到一半自己把这一轮取消了」。跑完之后才 refresh，让服务端把会话列表、
 * 用量与完整轨迹重新铺一遍。
 */
export function AgentWorkspace({
  conversationId,
  detail,
  catalog,
  unavailableReason,
}: {
  conversationId: string | null;
  detail: AgentConversationDetailDto | null;
  catalog: AgentCatalogDto | null;
  unavailableReason: string | null;
}) {
  const router = useRouter();

  const handleConversationChange = React.useCallback((id: string) => {
    if (typeof window === "undefined") return;
    const url = `/agents?c=${encodeURIComponent(id)}`;
    if (window.location.search === `?c=${encodeURIComponent(id)}`) return;
    window.history.replaceState(null, "", url);
  }, []);

  return (
    <AgentChat
      key={conversationId ?? "new"}
      variant="page"
      conversationId={conversationId}
      detail={detail}
      catalog={catalog}
      unavailableReason={unavailableReason}
      onConversationChange={handleConversationChange}
      onRunSettled={() => router.refresh()}
    />
  );
}

"use client";

import * as React from "react";
import Link from "next/link";
import { BinaryIcon, MessageSquareTextIcon, RefreshCwIcon } from "lucide-react";

import { EmbeddingModelConfigManager } from "@/components/settings/embedding-model-config-manager";
import { LlmModelConfigManager } from "@/components/settings/llm-model-config-manager";
import { Button } from "@/components/ui/button";
import type { EmbeddingModelConfigDto, LlmModelConfigDto } from "@maple/shared";

type AiSettingsTabsProps = {
  llmItems: LlmModelConfigDto[];
  /**
   * 向量模型列表：单独降级。
   * 后端尚未迁移 / 接口不可用时只让这一页签报错，对话模型照常可配。
   */
  embedding: { ok: true; items: EmbeddingModelConfigDto[] } | { ok: false; message: string };
};

const TABS = [
  { key: "llm", label: "对话模型", icon: MessageSquareTextIcon },
  { key: "embedding", label: "向量模型", icon: BinaryIcon },
] as const;

type TabKey = (typeof TABS)[number]["key"];

/**
 * AI 模型设置的两个页签：对话模型（LLM）与向量模型（embedding）。
 *
 * 两个管理面板各自维护列表状态，切换时按需挂载——重新挂载会吃到 router.refresh()
 * 之后的最新服务端数据，避免「改了却看到旧值」。
 */
export function AiSettingsTabs({ llmItems, embedding }: AiSettingsTabsProps) {
  const [tab, setTab] = React.useState<TabKey>("llm");
  const id = React.useId();

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="AI 模型类型" className="glass-bar-inline flex gap-1 p-1.5">
        {TABS.map((item) => {
          const Icon = item.icon;
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              role="tab"
              id={`${id}-tab-${item.key}`}
              aria-selected={active}
              aria-controls={`${id}-panel-${item.key}`}
              data-active={active || undefined}
              className="bar-pill focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              onClick={() => setTab(item.key)}
            >
              <Icon className="size-4" aria-hidden />
              {item.label}
            </button>
          );
        })}
      </div>

      {tab === "llm" ? (
        <div role="tabpanel" id={`${id}-panel-llm`} aria-labelledby={`${id}-tab-llm`}>
          <LlmModelConfigManager items={llmItems} />
        </div>
      ) : (
        <div role="tabpanel" id={`${id}-panel-embedding`} aria-labelledby={`${id}-tab-embedding`}>
          {embedding.ok ? (
            <EmbeddingModelConfigManager items={embedding.items} />
          ) : (
            <div role="alert" className="glass-panel border-destructive/25 p-6">
              <h2 className="font-serif text-lg font-medium tracking-tight">
                向量模型列表暂时打不开
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                {embedding.message}
              </p>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                对话模型不受影响，可以先切回「对话模型」页签继续配置。
              </p>
              <Button asChild variant="outline" size="sm" className="mt-4 rounded-full">
                <Link href="/settings/ai">
                  <RefreshCwIcon aria-hidden />
                  重试
                </Link>
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

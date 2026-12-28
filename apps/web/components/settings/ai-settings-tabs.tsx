"use client";

import * as React from "react";
import Link from "next/link";
import { BinaryIcon, GaugeIcon, ImageIcon, MessageSquareTextIcon, RefreshCwIcon } from "lucide-react";

import { AgentBudgetPanel } from "@/components/settings/agent-budget-panel";
import { EmbeddingModelConfigManager } from "@/components/settings/embedding-model-config-manager";
import { ImageGenModelConfigManager } from "@/components/settings/image-gen-model-config-manager";
import { LlmModelConfigManager } from "@/components/settings/llm-model-config-manager";
import { Button } from "@/components/ui/button";
import type { AgentBudgetSettingsDto, EmbeddingModelConfigDto, ImageGenModelConfigDto, LlmModelConfigDto } from "@maple/shared";

type AiSettingsTabsProps = {
  llmItems: LlmModelConfigDto[];
  /**
   * 向量模型列表：单独降级。
   * 后端尚未迁移 / 接口不可用时只让这一页签报错，对话模型照常可配。
   */
  embedding: { ok: true; items: EmbeddingModelConfigDto[] } | { ok: false; message: string };
  /** 文生图模型：同样单独降级，读不到不影响其它页签 */
  imageGen: { ok: true; items: ImageGenModelConfigDto[] } | { ok: false; message: string };
  /** 智能体 token 预算：同样单独降级，读不到不影响其它页签 */
  budget: { ok: true; dto: AgentBudgetSettingsDto } | { ok: false; message: string };
};

const TABS = [
  { key: "llm", label: "对话模型", icon: MessageSquareTextIcon },
  { key: "embedding", label: "向量模型", icon: BinaryIcon },
  { key: "imageGen", label: "文生图", icon: ImageIcon },
  { key: "budget", label: "智能体额度", icon: GaugeIcon },
] as const;

type TabKey = (typeof TABS)[number]["key"];

/**
 * AI 模型设置的四个页签：对话模型（LLM）、向量模型（embedding）、文生图与智能体额度。
 *
 * 前三个管理面板各自维护列表状态，切换时按需挂载——重新挂载会吃到 router.refresh()
 * 之后的最新服务端数据，避免「改了却看到旧值」。
 *
 * sm 以下页签只留图标（aria-label + title 兼顾读屏与悬停），与设置页 / 每日记录的页签同口径。
 */
export function AiSettingsTabs({ llmItems, embedding, imageGen, budget }: AiSettingsTabsProps) {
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
              aria-label={item.label}
              title={item.label}
              data-active={active || undefined}
              className="bar-pill px-2.5 sm:px-3.5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              onClick={() => setTab(item.key)}
            >
              <Icon className="size-4" aria-hidden />
              <span className="hidden sm:inline">{item.label}</span>
            </button>
          );
        })}
      </div>

      {tab === "llm" ? (
        <div role="tabpanel" id={`${id}-panel-llm`} aria-labelledby={`${id}-tab-llm`}>
          <LlmModelConfigManager items={llmItems} />
        </div>
      ) : tab === "budget" ? (
        <div role="tabpanel" id={`${id}-panel-budget`} aria-labelledby={`${id}-tab-budget`}>
          {budget.ok ? (
            <AgentBudgetPanel key={budgetKey(budget.dto)} initial={budget.dto} />
          ) : (
            <BudgetUnavailable message={budget.message} />
          )}
        </div>
      ) : tab === "imageGen" ? (
        <div role="tabpanel" id={`${id}-panel-imageGen`} aria-labelledby={`${id}-tab-imageGen`}>
          {imageGen.ok ? (
            <ImageGenModelConfigManager items={imageGen.items} />
          ) : (
            <ImageGenUnavailable message={imageGen.message} />
          )}
        </div>
      ) : (
        <div role="tabpanel" id={`${id}-panel-embedding`} aria-labelledby={`${id}-tab-embedding`}>
          {embedding.ok ? (
            <EmbeddingModelConfigManager items={embedding.items} />
          ) : (
            <EmbeddingUnavailable message={embedding.message} />
          )}
        </div>
      )}
    </div>
  );
}

/** 服务端数据变化（router.refresh() 后）时让面板重新挂载吃到新值 */
function budgetKey(dto: AgentBudgetSettingsDto): string {
  return `${dto.tokenBudget ?? "-"}/${dto.dailyTokenLimit ?? "-"}`;
}

function BudgetUnavailable({ message }: { message: string }) {
  return (
    <div role="alert" className="glass-panel border-destructive/25 p-6">
      <h2 className="font-serif text-lg font-medium tracking-tight">智能体额度暂时打不开</h2>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{message}</p>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        模型配置不受影响，可以先切回其它页签继续配置。
      </p>
      <Button asChild variant="outline" size="sm" className="mt-4 rounded-full">
        <Link href="/settings/ai">
          <RefreshCwIcon aria-hidden />
          重试
        </Link>
      </Button>
    </div>
  );
}

function EmbeddingUnavailable({ message }: { message: string }) {
  return (
    <div role="alert" className="glass-panel border-destructive/25 p-6">
      <h2 className="font-serif text-lg font-medium tracking-tight">
        向量模型列表暂时打不开
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{message}</p>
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
  );
}

function ImageGenUnavailable({ message }: { message: string }) {
  return (
    <div role="alert" className="glass-panel border-destructive/25 p-6">
      <h2 className="font-serif text-lg font-medium tracking-tight">
        文生图模型列表暂时打不开
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{message}</p>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        其它模型配置不受影响，可以先切回其它页签继续配置。
      </p>
      <Button asChild variant="outline" size="sm" className="mt-4 rounded-full">
        <Link href="/settings/ai">
          <RefreshCwIcon aria-hidden />
          重试
        </Link>
      </Button>
    </div>
  );
}

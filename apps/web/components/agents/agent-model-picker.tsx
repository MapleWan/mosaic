"use client";

import * as React from "react";
import { CheckIcon, ChevronDownIcon, CpuIcon } from "lucide-react";
import { toast } from "sonner";

import { ProviderLogo } from "@/components/brand/provider-logo";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { LLM_PROVIDER_PRESETS, type LlmModelConfigDto } from "@maple/shared";

/**
 * 模型选择的落点：存 localStorage 而不是会话字段。
 *
 * 换模型是「这一阵子想用谁」的偏好，不是某条会话的属性 —— 存进会话意味着每次换会话
 * 都要重新挑一遍。存 id 而不是整套配置：配置被删后只剩一个失效 id，回落到默认模型即可，
 * 不会把旧的服务地址 / Key 提示一起搬出来。
 */
const MODEL_STORAGE_KEY = "mosaic.agent.modelConfigId";

function providerLabel(provider: string): string {
  const preset = (LLM_PROVIDER_PRESETS as Record<string, { label: string } | undefined>)[provider];
  return preset?.label ?? provider;
}

/** 配置存在但该供应商要求 Key 时没填 —— 选了也跑不起来，置灰而不是让它失败一次 */
function missingKey(model: LlmModelConfigDto): boolean {
  const preset = (LLM_PROVIDER_PRESETS as Record<string, { apiKeyRequired?: boolean } | undefined>)[
    model.provider
  ];
  return !model.hasApiKey && preset?.apiKeyRequired === true;
}

/** 默认模型：服务端 isDefault 优先，否则取列表第一条（与服务端回落口径一致） */
export function defaultModelOf(models: LlmModelConfigDto[]): LlmModelConfigDto | null {
  return models.find((model) => model.isDefault) ?? models[0] ?? null;
}

export function useAgentModelSelection(models: LlmModelConfigDto[]) {
  const [modelConfigId, setModelConfigId] = React.useState<string | null>(null);

  // 首帧不读 localStorage：RSC 与浏览器渲染的内容必须一致，恢复放在挂载后
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(MODEL_STORAGE_KEY);
    } catch {
      return;
    }
    // 配置可能已被删除：列表里没有就回落默认模型，顺手清掉失效记录
    if (!stored) return;
    if (models.some((model) => model.id === stored)) {
      setModelConfigId(stored);
    } else {
      try {
        window.localStorage.removeItem(MODEL_STORAGE_KEY);
      } catch {
        // 隐私模式下写不了，忽略
      }
    }
  }, [models]);

  const select = React.useCallback(
    (id: string | null) => {
      setModelConfigId(id);
      try {
        if (id) window.localStorage.setItem(MODEL_STORAGE_KEY, id);
        else window.localStorage.removeItem(MODEL_STORAGE_KEY);
      } catch {
        // 存不了就只在本页生效，不影响这一轮对话
      }
      const label = id
        ? (models.find((model) => model.id === id)?.displayName ?? "所选模型")
        : defaultModelOf(models)?.displayName;
      toast.success(label ? `已切换模型：${label}` : "已切换回默认模型");
    },
    [models],
  );

  return { modelConfigId, select };
}

/**
 * 模型切换器：工作台顶栏与浮层头部共用。
 *
 * 按供应商分组而不是平铺：「同一个人配了 3 家 8 个模型」是常态，平铺列表里找模型
 * 要靠肉眼扫全表；分组后先定位供应商再挑具体模型，和设置页的展示口径也一致。
 *
 * 触发胶囊在宽屏带上模型名：只靠品牌图标分辨「哪一档模型」太依赖记忆，而输入框
 * 底栏在桌面端有富余宽度，直接写出来更省事；窄屏（<lg）空间紧张，仍只留图标，
 * 完整模型名放在 title / aria-label 里，悬停或读屏都能拿到。
 */
export function AgentModelPicker({
  models,
  value,
  onChange,
  compact = false,
  className,
}: {
  models: LlmModelConfigDto[];
  /** null = 跟随默认模型 */
  value: string | null;
  onChange: (id: string | null) => void;
  compact?: boolean;
  className?: string;
}) {
  const current = value ? models.find((model) => model.id === value) : null;
  const fallback = defaultModelOf(models);
  const label = current?.displayName ?? (fallback ? `默认 · ${fallback.displayName}` : "默认模型");
  // 胶囊上的文字比 title 短一截：跟随默认模型时只写模型名，「默认」这层语义交给下拉列表
  const shortLabel = current?.displayName ?? fallback?.displayName ?? "默认模型";
  // 胶囊上的图标跟着「实际会干活的模型」：没手选时展示的是默认模型的厂商
  const currentProvider = current?.provider ?? fallback?.provider ?? null;

  const groups = React.useMemo(() => {
    const map = new Map<string, LlmModelConfigDto[]>();
    for (const model of models) {
      const list = map.get(model.provider) ?? [];
      list.push(model);
      map.set(model.provider, list);
    }
    return [...map.entries()];
  }, [models]);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size={compact ? "sm" : "default"}
          className={cn(
            "min-w-0 gap-1 rounded-full border border-border/60 bg-card/60 font-normal text-muted-foreground",
            "hover:border-border hover:text-foreground",
            compact ? "h-7 px-2" : "h-8 px-2",
            className,
          )}
          aria-label={`切换模型，当前为 ${label}`}
          title={`切换模型，当前为 ${label}`}
        >
          {currentProvider ? (
            <ProviderLogo provider={currentProvider} className="size-3.5 shrink-0" />
          ) : (
            <CpuIcon className="size-3.5 shrink-0 text-primary/80" aria-hidden />
          )}
          <span className="hidden max-w-40 shrink truncate text-xs lg:inline-block">{shortLabel}</span>
          <ChevronDownIcon className="size-3 shrink-0 opacity-60" aria-hidden />
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="text-[0.7rem] text-muted-foreground">切换模型</DropdownMenuLabel>

        <DropdownMenuItem onSelect={() => onChange(null)} className="items-start gap-2">
          <CheckIcon
            className={cn("mt-0.5 size-3.5 shrink-0", value ? "opacity-0" : "opacity-100")}
            aria-hidden
          />
          <span className="min-w-0">
            <span className="block truncate text-sm">默认模型</span>
            <span className="block truncate text-[0.7rem] text-muted-foreground">
              {fallback?.displayName ?? "跟随「设置 → AI 模型」"}
            </span>
          </span>
        </DropdownMenuItem>

        {groups.map(([provider, items]) => (
          <React.Fragment key={provider}>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="flex items-center gap-1.5 text-[0.65rem] tracking-wider text-muted-foreground uppercase">
              <ProviderLogo provider={provider} className="size-3" />
              {providerLabel(provider)}
            </DropdownMenuLabel>
            {items.map((model) => {
              const unusable = missingKey(model);
              const selected = model.id === value;
              return (
                <DropdownMenuItem
                  key={model.id}
                  disabled={unusable}
                  onSelect={() => onChange(model.id)}
                  className="items-start gap-2"
                >
                  <CheckIcon
                    className={cn("mt-0.5 size-3.5 shrink-0", selected ? "opacity-100" : "opacity-0")}
                    aria-hidden
                  />
                  <span className="min-w-0">
                    <span className="block truncate text-sm">{model.displayName}</span>
                    <span className="block truncate text-[0.7rem] text-muted-foreground">
                      {model.modelId}
                      {unusable ? " · 未配置 Key" : ""}
                    </span>
                  </span>
                </DropdownMenuItem>
              );
            })}
          </React.Fragment>
        ))}

        {models.length === 0 && (
          <p className="px-2 py-2 text-xs leading-relaxed text-muted-foreground">
            还没有可用模型，先到「设置 → AI 模型」添加一个。
          </p>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

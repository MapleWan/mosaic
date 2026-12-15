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
import { updateAgentConversationModel } from "@/lib/api/agents";
import { toErrorMessage } from "@/lib/api/client";
import { cn } from "@/lib/utils";
import { LLM_PROVIDER_PRESETS, type LlmModelConfigDto } from "@maple/shared";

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

/**
 * 会话级模型选择：模型是「这条会话用谁回答」的属性，因此落库而不是 localStorage。
 *
 * 为什么不再是全局偏好：用户会同时维护多条会话 —— A 用推理模型问代码、
 * B 用便宜模型问琐事，模型跟着会话走才不用每次来回切。落库还顺带解决了
 * 「刷新 / 换浏览器 / 换入口（工作台 ↔ 浮层）还对不上」的问题。
 *
 * 新会话一律从「跟随默认模型」起步（null）：那是「这条会话还没选过模型」的干净状态，
 * 用户切了才记下来。
 */
export function useAgentModelSelection(
  models: LlmModelConfigDto[],
  options: {
    /** 当前会话 id；null = 还没建会话的草稿 */
    conversationId?: string | null;
    /** 会话库里记着的模型（会话详情的 modelConfigId） */
    storedModelConfigId?: string | null;
  } = {},
) {
  const { conversationId = null, storedModelConfigId = null } = options;
  const [modelConfigId, setModelConfigId] = React.useState<string | null>(null);
  /** 当前选择的旁路镜像：保存失败要回滚，回滚需要一个不受闭包影响的旧值 */
  const currentRef = React.useRef<string | null>(null);

  // 换会话 = 换模型：库里记着什么就用什么
  const prevConversationRef = React.useRef<string | null>(conversationId);
  React.useEffect(() => {
    const previous = prevConversationRef.current;
    prevConversationRef.current = conversationId;
    // 草稿转正（首次提问拿到会话 id）：刚提交给服务端的模型就是这条会话的模型，
    // 库里详情还没回来（此时还是 null），不能用它把刚选好的模型盖回默认。
    if (previous === null && conversationId !== null) return;
    currentRef.current = storedModelConfigId;
    setModelConfigId(storedModelConfigId);
  }, [conversationId, storedModelConfigId]);

  /**
   * 模型配置被删后，会话里记的 id 会悬空（那边不建外键）。
   * 悬空 id 跑起来只会报错，不如回落默认模型，并顺手把失效记录清掉。
   */
  React.useEffect(() => {
    if (!modelConfigId) return;
    // 列表还没拉回来时不能判失效，否则会把刚选好的模型误清成默认
    if (models.length === 0) return;
    if (models.some((model) => model.id === modelConfigId)) return;
    currentRef.current = null;
    setModelConfigId(null);
    if (conversationId) {
      void updateAgentConversationModel(conversationId, null).catch(() => {
        // 清不掉也不影响使用：下次进来前端照样回落默认
      });
    }
  }, [models, modelConfigId, conversationId]);

  const select = React.useCallback(
    (id: string | null) => {
      const previous = currentRef.current;
      currentRef.current = id;
      setModelConfigId(id);
      const label = id
        ? (models.find((model) => model.id === id)?.displayName ?? "所选模型")
        : defaultModelOf(models)?.displayName;
      toast.success(label ? `已切换模型：${label}` : "已切换回默认模型");
      // 草稿还没建会话：先记在本地，随下一条提问发给服务端，建会话时一并落库
      if (!conversationId) return;
      void updateAgentConversationModel(conversationId, id).catch((error) => {
        currentRef.current = previous;
        setModelConfigId(previous);
        toast.error(toErrorMessage(error, "模型切换没能保存，已恢复原来的选择"));
      });
    },
    [conversationId, models],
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

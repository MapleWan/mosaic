"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircleIcon,
  ChevronDownIcon,
  CircleCheckIcon,
  CircleXIcon,
  KeyRoundIcon,
  Loader2Icon,
  PencilIcon,
  PlugZapIcon,
  PlusIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SaveIcon,
  StarIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { ProviderLogo } from "@/components/brand/provider-logo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/ui/password-input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ApiClientError, toErrorMessage } from "@/lib/api/client";
import {
  createLlmModelConfigs,
  deleteLlmModelConfig,
  probeLlmModels,
  testLlmModelConfig,
  updateLlmModelConfig,
} from "@/lib/api/llm-model-configs";
import {
  applyEffortMetadata,
  buildReasoningOptions,
  LLM_MODELS_PER_PROVIDER_LIMIT,
  LLM_PROVIDER_ORDER,
  LLM_PROVIDER_PRESETS,
  LLM_REASONING_EFFORT_LABELS,
  resolveLlmReasoningCapability,
  type LlmModelConfigDto,
  type LlmModelInfo,
  type LlmModelTestResultDto,
  type LlmProvider,
  type LlmReasoningCapability,
  type LlmReasoningEffort,
} from "@maple/shared";

/** 一条模型的可改字段（新增时只有供应商 / 地址 / Key 生效） */
type FormState = {
  provider: LlmProvider | "";
  baseUrl: string;
  apiKey: string;
  modelId: string;
  displayName: string;
  /** 上下文窗口，单位 K（1024 token）；提交时换算成 token */
  contextWindow: string;
  reasoningEffort: LlmReasoningEffort;
  isDefault: boolean;
};

type FieldName =
  | "provider"
  | "baseUrl"
  | "apiKey"
  | "modelId"
  | "displayName"
  | "contextWindow"
  | "reasoningEffort"
  | "models";

type FieldErrors = Partial<Record<FieldName, string>>;

/** 新增时勾选中的一个模型 */
type ModelDraft = {
  modelId: string;
  /** 上游返回的上下文窗口（token）；null = 用表单里的默认值 */
  contextWindow: number | null;
};

/** 一次测试的结局：要么拿到上游的真实结果，要么请求本身没发出去 */
type TestOutcome =
  | { kind: "result"; result: LlmModelTestResultDto }
  | { kind: "error"; message: string };

/** 按供应商分组（同一供应商下可以有多个不同 Key / 地址的模型） */
type ProviderGroup = { provider: LlmProvider; models: LlmModelConfigDto[] };

/** 上下文窗口上下限（单位 K，与服务端 schema 的 1024 ~ 4_000_000 token 对应） */
const MIN_CONTEXT_WINDOW_K = 1;
const MAX_CONTEXT_WINDOW_K = 3906;
/** 供应商没返回上下文窗口时的兜底值 */
const DEFAULT_CONTEXT_WINDOW_K = "128";
const MODEL_ID_PATTERN = /^[A-Za-z0-9._:\-/]+$/;

/** token → K（保留小数，历史非整 K 的值不至于被静默改写） */
function tokenToKString(tokens: number): string {
  return String(tokens / 1024);
}

/** K → token；仅在 K 为整数时才调用（提交前已校验） */
function kToToken(k: number): number {
  return k * 1024;
}

/** token → 整数 K：供应商返回的窗口未必是 1024 的整数倍，自动填充时取整 */
function tokenToKRounded(tokens: number): string {
  return String(Math.max(MIN_CONTEXT_WINDOW_K, Math.round(tokens / 1024)));
}

/** 列表展示用：token → 「NK」 */
function formatContextWindowK(tokens: number): string {
  return `${tokenToKRounded(tokens)}K`;
}

/** 静态能力表 + /models 返回的 effort 元数据 */
function capabilityFor(
  provider: LlmProvider,
  modelId: string,
  models: readonly LlmModelInfo[],
): LlmReasoningCapability {
  const base = resolveLlmReasoningCapability(provider, modelId);
  const meta = models.find((item) => item.id === modelId.trim());
  if (!meta) return base;
  return applyEffortMetadata(base, {
    supportedEfforts: meta.supportedEfforts,
    defaultEffort: meta.defaultEffort,
  });
}

/** 换供应商 / 换模型后，当前档位若已不在可选范围内就回落到官方默认 */
function effortFor(
  provider: LlmProvider | "",
  modelId: string,
  models: readonly LlmModelInfo[],
  current: LlmReasoningEffort,
): LlmReasoningEffort {
  if (!provider) return current;
  const capability = capabilityFor(provider, modelId, models);
  return buildReasoningOptions(capability).includes(current) ? current : capability.defaultLevel;
}

function emptyForm(): FormState {
  return {
    provider: "",
    baseUrl: "",
    apiKey: "",
    modelId: "",
    displayName: "",
    contextWindow: "",
    reasoningEffort: "auto",
    isDefault: false,
  };
}

function formFromConfig(config: LlmModelConfigDto): FormState {
  return {
    provider: config.provider,
    baseUrl: config.baseUrl,
    apiKey: "",
    modelId: config.modelId,
    displayName: config.displayName,
    contextWindow: tokenToKString(config.contextWindow),
    reasoningEffort: config.reasoningEffort,
    isDefault: config.isDefault,
  };
}

/** 把 zod flattenError 的字段错误压成「字段 → 首条文案」 */
function parseFieldErrors(details: unknown): FieldErrors {
  if (!details || typeof details !== "object") return {};
  const fieldErrors = (details as { fieldErrors?: Record<string, string[] | undefined> })
    .fieldErrors;
  if (!fieldErrors) return {};
  const result: FieldErrors = {};
  for (const [key, messages] of Object.entries(fieldErrors)) {
    const first = Array.isArray(messages) ? messages[0] : undefined;
    if (first) result[key as FieldName] = first;
  }
  return result;
}

/** 当前 baseUrl 是否就是某个内置供应商的预填地址（用于切换供应商时判断要不要替换） */
function isPresetBaseUrl(baseUrl: string): boolean {
  if (!baseUrl) return true;
  return LLM_PROVIDER_ORDER.some(
    (provider) => LLM_PROVIDER_PRESETS[provider].defaultBaseUrl === baseUrl,
  );
}

type LlmModelConfigManagerProps = {
  /** 首屏由服务端取好，客户端只做写操作后的本地更新 */
  items: LlmModelConfigDto[];
};

/**
 * 用户级 LLM 模型配置管理。
 *
 * - 只有一个「新增模型」入口：选供应商 → 填地址与 API Key → 勾选一个或多个模型 → 保存；
 * - 同一供应商可以分多次新增，每次都可以填另一个 Key；列表按供应商分组展示；
 * - 编辑一次只改一条模型，不波及同供应商下的其他模型；
 * - API Key 一律不回显：编辑时留空表示保持不变，需要清除时显式点「清除已保存的 Key」；
 * - 上下文窗口以 K 为单位输入（1 K = 1024 token），提交时换算成 token；
 * - 思考强度存官方原值，可选档位随「供应商 + 模型」而变，不静默下发无效参数；
 * - 列表与表单都能直接测试：服务端向上游发一次最小对话请求，只回结果，不落库。
 */
export function LlmModelConfigManager({ items }: LlmModelConfigManagerProps) {
  const router = useRouter();
  const id = React.useId();

  const [list, setList] = React.useState<LlmModelConfigDto[]>(items);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<LlmModelConfigDto | null>(null);
  const [form, setForm] = React.useState<FormState>(emptyForm);
  const [baseline, setBaseline] = React.useState<FormState>(emptyForm);
  const [clearApiKey, setClearApiKey] = React.useState(false);
  const [fieldErrors, setFieldErrors] = React.useState<FieldErrors>({});
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  /** 从供应商拉到的模型列表；拉取失败时保持为空，Model ID 仍可手填 */
  const [models, setModels] = React.useState<LlmModelInfo[]>([]);
  const [probing, setProbing] = React.useState(false);
  const [probeError, setProbeError] = React.useState<string | null>(null);
  /** 编辑模式下模型下拉面板的开关状态 */
  const [modelPickerOpen, setModelPickerOpen] = React.useState(false);
  const modelPickerRef = React.useRef<HTMLDivElement>(null);
  /**
   * 显示名是否被用户手动改过。
   * 用 ref 而不是 state：改 Model ID 时要在同一次 setForm 里判断，不能读到上一帧的值。
   */
  const displayNameTouchedRef = React.useRef(false);

  /** 新增模式：已勾选的模型、候选筛选、手填输入、默认上下文窗口 */
  const [drafts, setDrafts] = React.useState<ModelDraft[]>([]);
  const [modelFilter, setModelFilter] = React.useState("");
  const [manualModelId, setManualModelId] = React.useState("");
  const [defaultContextWindow, setDefaultContextWindow] = React.useState(
    DEFAULT_CONTEXT_WINDOW_K,
  );

  /** 测试状态：表单（编辑单条 / 新增批量）与列表逐条 */
  const [testing, setTesting] = React.useState(false);
  const [testError, setTestError] = React.useState<string | null>(null);
  const [editResult, setEditResult] = React.useState<TestOutcome | null>(null);
  const [draftResults, setDraftResults] = React.useState<Record<string, TestOutcome>>({});
  const [rowTestingId, setRowTestingId] = React.useState<string | null>(null);
  const [rowResults, setRowResults] = React.useState<Record<string, TestOutcome>>({});

  const [deleteTarget, setDeleteTarget] = React.useState<LlmModelConfigDto | null>(null);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);
  const [deleting, setDeleting] = React.useState(false);

  const preset = form.provider ? LLM_PROVIDER_PRESETS[form.provider] : null;
  const isEditing = editing !== null;

  /** 按供应商分组，组内保持服务端给的顺序（默认项在前） */
  const groups = React.useMemo<ProviderGroup[]>(() => {
    const map = new Map<LlmProvider, LlmModelConfigDto[]>();
    for (const config of list) {
      const bucket = map.get(config.provider);
      if (bucket) bucket.push(config);
      else map.set(config.provider, [config]);
    }
    return LLM_PROVIDER_ORDER.filter((provider) => map.has(provider)).map((provider) => ({
      provider,
      models: map.get(provider)!,
    }));
  }, [list]);

  /** 当前供应商已保存的模型数与剩余名额 */
  const existingCount = React.useMemo(
    () => (form.provider ? list.filter((item) => item.provider === form.provider).length : 0),
    [list, form.provider],
  );
  const remainingSlots = LLM_MODELS_PER_PROVIDER_LIMIT - existingCount;

  const selectedIds = React.useMemo(() => new Set(drafts.map((draft) => draft.modelId)), [drafts]);

  const filteredModels = React.useMemo(() => {
    const keyword = modelFilter.trim().toLowerCase();
    if (!keyword) return models;
    return models.filter(
      (model) =>
        model.id.toLowerCase().includes(keyword) ||
        (model.name ?? "").toLowerCase().includes(keyword),
    );
  }, [models, modelFilter]);

  const capability = React.useMemo<LlmReasoningCapability>(() => {
    if (!form.provider) {
      return {
        supportedLevels: [],
        defaultLevel: "auto",
        canDisableThinking: false,
        hint: "先选供应商并填写 Model ID，再决定思考强度有哪些可选档位。",
      };
    }
    return capabilityFor(form.provider, form.modelId, models);
  }, [form.provider, form.modelId, models]);

  const supportedOptions = React.useMemo(() => new Set(buildReasoningOptions(capability)), [
    capability,
  ]);

  /**
   * 下拉选项 = 官方可选档位 + 已保存但当前模型不支持的值。
   * 后者只在编辑旧配置时出现：保留展示，避免打开表单就变成空白，但会标明不支持。
   */
  const reasoningOptions = React.useMemo(() => {
    const options = buildReasoningOptions(capability);
    return options.includes(form.reasoningEffort) ? options : [...options, form.reasoningEffort];
  }, [capability, form.reasoningEffort]);

  function patch(next: Partial<FormState>) {
    setForm((prev) => ({ ...prev, ...next }));
  }

  function resetProbe() {
    setModels([]);
    setProbeError(null);
    setProbing(false);
    setModelPickerOpen(false);
    setModelFilter("");
  }

  /** 打开表单前清掉上一次的测试结论，避免旧结果误导 */
  function resetTest() {
    setTesting(false);
    setTestError(null);
    setEditResult(null);
    setDraftResults({});
  }

  function openCreate() {
    setEditing(null);
    setForm(emptyForm());
    setBaseline(emptyForm());
    setClearApiKey(false);
    setFieldErrors({});
    setError(null);
    setDrafts([]);
    setManualModelId("");
    setDefaultContextWindow(DEFAULT_CONTEXT_WINDOW_K);
    displayNameTouchedRef.current = false;
    resetProbe();
    resetTest();
    setDialogOpen(true);
  }

  function openEdit(config: LlmModelConfigDto) {
    const next = formFromConfig(config);
    setEditing(config);
    setForm(next);
    setBaseline(next);
    setClearApiKey(false);
    setFieldErrors({});
    setError(null);
    // 旧配置的显示名若已被人工命名过（与 Model ID 不同），后续改 Model ID 时不再覆盖它
    displayNameTouchedRef.current =
      config.displayName.trim() !== "" && config.displayName.trim() !== config.modelId.trim();
    resetProbe();
    resetTest();
    setDialogOpen(true);
  }

  /**
   * 切换供应商：
   * - 内置供应商预填官方地址，但只在当前值还是「某个预填值」或空时才替换；
   * - OpenAI Compatible 没有统一地址，清空并要求手填；
   * - 换了供应商，之前拉到的模型列表、已勾选的模型与思考档位都不再适用，一律作废。
   */
  function handleProviderChange(next: LlmProvider) {
    const nextPreset = LLM_PROVIDER_PRESETS[next];
    setModels([]);
    setProbeError(null);
    setDrafts([]);
    setDraftResults({});
    setForm((prev) => {
      const baseUrl = nextPreset.defaultBaseUrl
        ? isPresetBaseUrl(prev.baseUrl)
          ? nextPreset.defaultBaseUrl
          : prev.baseUrl
        : "";
      return {
        ...prev,
        provider: next,
        baseUrl,
        reasoningEffort: effortFor(next, prev.modelId, [], prev.reasoningEffort),
      };
    });
    setClearApiKey(false);
  }

  /** 恢复当前供应商的官方默认地址 */
  function restoreDefaultBaseUrl() {
    if (!preset?.defaultBaseUrl) return;
    patch({ baseUrl: preset.defaultBaseUrl });
  }

  /**
   * 改 Model ID（编辑模式）：既可以从拉取到的列表里选，也可以完全手填。
   *
   * - 显示名默认与 Model ID 保持一致；用户手动改过显示名后就不再被覆盖；
   * - 命中列表项时顺带补上上下文窗口（K），并按新模型重算思考档位。
   */
  function handleModelIdChange(nextModelId: string) {
    setForm((prev) => {
      const meta = models.find((item) => item.id === nextModelId.trim());
      const next: FormState = { ...prev, modelId: nextModelId };
      if (!displayNameTouchedRef.current) {
        next.displayName = nextModelId.trim();
      }
      if (meta?.contextWindow) {
        next.contextWindow = tokenToKRounded(meta.contextWindow);
      }
      next.reasoningEffort = effortFor(prev.provider, nextModelId, models, prev.reasoningEffort);
      return next;
    });
  }

  /** 勾选 / 取消勾选候选模型（新增模式） */
  function toggleDraft(model: LlmModelInfo) {
    setDrafts((prev) => {
      if (prev.some((draft) => draft.modelId === model.id)) {
        return prev.filter((draft) => draft.modelId !== model.id);
      }
      if (prev.length >= remainingSlots) return prev;
      return [...prev, { modelId: model.id, contextWindow: model.contextWindow }];
    });
  }

  function removeDraft(modelId: string) {
    setDrafts((prev) => prev.filter((draft) => draft.modelId !== modelId));
    setDraftResults((prev) => {
      if (!(modelId in prev)) return prev;
      const next = { ...prev };
      delete next[modelId];
      return next;
    });
  }

  /** 手动添加一个不在列表里的 Model ID（新增模式） */
  function addManualDraft() {
    const modelId = manualModelId.trim();
    const fail = (message: string) => setFieldErrors((prev) => ({ ...prev, models: message }));
    if (!modelId) return fail("请填写 Model ID");
    if (!MODEL_ID_PATTERN.test(modelId)) return fail("Model ID 仅允许字母、数字与 . _ : - /");
    if (selectedIds.has(modelId)) return fail(`已经选过 ${modelId}`);
    if (drafts.length >= remainingSlots) {
      return fail(`该供应商最多还能新增 ${Math.max(remainingSlots, 0)} 个模型`);
    }
    setDrafts((prev) => [...prev, { modelId, contextWindow: null }]);
    setManualModelId("");
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next.models;
      return next;
    });
  }

  /**
   * 拉取供应商模型列表。
   *
   * 失败不阻塞：列表拉不到时 Model ID 依旧可以手填，不会出现「配不了」的死路。
   */
  async function handleProbe() {
    if (probing) return;
    const baseUrl = form.baseUrl.trim();
    if (!baseUrl) {
      setProbeError("请先填写服务地址");
      return;
    }
    const apiKey = form.apiKey.trim();
    const configId = isEditing && editing?.hasApiKey && !clearApiKey ? editing.id : undefined;
    if (!apiKey && !configId) {
      setProbeError("请先填写 API Key");
      return;
    }

    setProbing(true);
    setProbeError(null);
    try {
      const result = await probeLlmModels({
        baseUrl,
        ...(apiKey ? { apiKey } : {}),
        ...(configId ? { configId } : {}),
      });
      setModels(result.items);
      if (result.items.length === 0) {
        setProbeError("供应商没有返回任何模型，可以手动填写 Model ID。");
      }
    } catch (err) {
      setModels([]);
      setProbeError(toErrorMessage(err, "拉取模型列表失败，可以手动填写 Model ID。"));
    } finally {
      setProbing(false);
    }
  }

  function validate(): FieldErrors {
    const errors: FieldErrors = {};
    if (!form.provider) errors.provider = "请选择供应商";
    if (!form.baseUrl.trim()) errors.baseUrl = "请填写服务地址";

    if (!isEditing) {
      // 新增：一次提交一批模型，Key 必须现填（同一供应商可以分多次用不同 Key 新增）
      if (drafts.length === 0) {
        errors.models = "请至少选择一个模型";
      } else if (drafts.length > remainingSlots) {
        errors.models = `${preset?.label ?? "该供应商"} 最多还能新增 ${Math.max(remainingSlots, 0)} 个模型`;
      }
      const defaultRaw = defaultContextWindow.trim();
      const defaultK = Number(defaultRaw);
      if (
        !defaultRaw ||
        !Number.isInteger(defaultK) ||
        defaultK < MIN_CONTEXT_WINDOW_K ||
        defaultK > MAX_CONTEXT_WINDOW_K
      ) {
        errors.contextWindow = `默认上下文窗口需为 ${MIN_CONTEXT_WINDOW_K} ~ ${MAX_CONTEXT_WINDOW_K} 之间的整数（单位 K）`;
      }
      if (preset?.apiKeyRequired && !form.apiKey.trim()) {
        errors.apiKey = `${preset.label} 需要填写 API Key`;
      }
      return errors;
    }

    if (!form.modelId.trim()) errors.modelId = "请填写 Model ID";
    if (!form.displayName.trim()) errors.displayName = "请填写显示名";
    const contextWindowRaw = form.contextWindow.trim();
    // 编辑时未改动就放行：历史值未必是 1024 的整数倍，不该因为打开表单就被逼着改
    if (contextWindowRaw !== baseline.contextWindow.trim()) {
      const contextWindowK = Number(contextWindowRaw);
      if (
        !contextWindowRaw ||
        !Number.isInteger(contextWindowK) ||
        contextWindowK < MIN_CONTEXT_WINDOW_K ||
        contextWindowK > MAX_CONTEXT_WINDOW_K
      ) {
        errors.contextWindow = `上下文窗口需为 ${MIN_CONTEXT_WINDOW_K} ~ ${MAX_CONTEXT_WINDOW_K} 之间的整数（单位 K）`;
      }
    }
    if (preset?.apiKeyRequired) {
      // 编辑时留空表示保留原 Key；只有「显式清除」或「原来就没有」才算没有 Key
      const hasKey = !clearApiKey && (editing.hasApiKey || Boolean(form.apiKey.trim()));
      if (!hasKey) errors.apiKey = `${preset.label} 需要填写 API Key`;
    }
    return errors;
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;

    const localErrors = validate();
    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      setError("请先修正标红的字段");
      return;
    }

    setSaving(true);
    setError(null);
    setFieldErrors({});

    try {
      if (isEditing && editing) {
        const payload: Record<string, unknown> = {};
        if (form.provider !== baseline.provider) payload.provider = form.provider;
        if (form.baseUrl.trim() !== baseline.baseUrl.trim()) {
          payload.baseUrl = form.baseUrl.trim();
        }
        if (form.modelId.trim() !== baseline.modelId.trim()) {
          payload.modelId = form.modelId.trim();
        }
        if (form.displayName.trim() !== baseline.displayName.trim()) {
          payload.displayName = form.displayName.trim();
        }
        if (form.contextWindow.trim() !== baseline.contextWindow.trim()) {
          payload.contextWindow = kToToken(Number(form.contextWindow));
        }
        if (form.reasoningEffort !== baseline.reasoningEffort) {
          payload.reasoningEffort = form.reasoningEffort;
        }
        if (form.isDefault !== baseline.isDefault) {
          payload.isDefault = form.isDefault;
        }
        // API Key 三态：填了新值才提交；显式清除才提交 null；留空一律不发
        if (clearApiKey) {
          payload.apiKey = null;
        } else if (form.apiKey.trim()) {
          payload.apiKey = form.apiKey.trim();
        }

        const updated = await updateLlmModelConfig(editing.id, payload);
        setList((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
        toast.success("模型配置已保存");
      } else {
        const provider = form.provider as LlmProvider;
        const defaultK = Number(defaultContextWindow.trim());
        const created = await createLlmModelConfigs({
          provider,
          baseUrl: form.baseUrl.trim(),
          isDefault: form.isDefault,
          // 本地自建端点允许没有凭据，此时不提交该字段
          ...(form.apiKey.trim() ? { apiKey: form.apiKey.trim() } : {}),
          models: drafts.map((draft) => ({
            modelId: draft.modelId,
            // 显示名默认与 Model ID 一致，保存后可以逐条改
            displayName: draft.modelId,
            contextWindow: draft.contextWindow ?? kToToken(defaultK),
            reasoningEffort: effortFor(provider, draft.modelId, models, "auto"),
          })),
        });
        setList((prev) => [...created.items, ...prev]);
        toast.success(`已新增 ${created.items.length} 个模型`);
      }

      setDialogOpen(false);
      router.refresh();
    } catch (err) {
      if (err instanceof ApiClientError) {
        setFieldErrors(parseFieldErrors(err.details));
        setError(err.message);
        if (err.code === "LLM_SECRET_UNAVAILABLE") {
          setError("服务端尚未配置 LLM 配置加密密钥，暂时无法保存 API Key，请联系管理员。");
        }
      } else {
        setError(toErrorMessage(err, "保存失败，请稍后重试"));
      }
      toast.error(toErrorMessage(err, "保存失败，请稍后重试"));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteLlmModelConfig(deleteTarget.id);
      setList((prev) => prev.filter((item) => item.id !== deleteTarget.id));
      setRowResults((prev) => {
        if (!(deleteTarget.id in prev)) return prev;
        const next = { ...prev };
        delete next[deleteTarget.id];
        return next;
      });
      setDeleteTarget(null);
      toast.success("模型配置已删除");
      router.refresh();
    } catch (err) {
      setDeleteError(toErrorMessage(err, "删除失败，请稍后重试"));
    } finally {
      setDeleting(false);
    }
  }

  /** 设为默认：只改这一项，不动其他字段 */
  async function handleSetDefault(config: LlmModelConfigDto) {
    try {
      const updated = await updateLlmModelConfig(config.id, { isDefault: true });
      setList((prev) =>
        prev.map((item) =>
          item.id === updated.id ? updated : { ...item, isDefault: false },
        ),
      );
      toast.success(`「${updated.displayName}」已设为默认`);
      router.refresh();
    } catch (err) {
      toast.error(toErrorMessage(err, "设置默认失败，请稍后重试"));
    }
  }

  /** 列表里点「测试」：用该条配置已保存的凭据直接测，不必先打开表单 */
  async function handleRowTest(config: LlmModelConfigDto) {
    if (rowTestingId) return;
    setRowTestingId(config.id);
    try {
      const result = await testLlmModelConfig({
        provider: config.provider,
        baseUrl: config.baseUrl,
        modelId: config.modelId,
        reasoningEffort: config.reasoningEffort,
        configId: config.id,
      });
      setRowResults((prev) => ({ ...prev, [config.id]: { kind: "result", result } }));
    } catch (err) {
      setRowResults((prev) => ({
        ...prev,
        [config.id]: {
          kind: "error",
          message: toErrorMessage(err, "测试失败，请稍后重试"),
        },
      }));
    } finally {
      setRowTestingId(null);
    }
  }

  /** 编辑模式：测表单里这一条（未保存也能测；未重填 Key 时回退到已保存的密文） */
  async function handleEditTest() {
    if (testing) return;
    const provider = form.provider;
    const baseUrl = form.baseUrl.trim();
    const modelId = form.modelId.trim();
    if (!provider) return setTestError("请先选择供应商");
    if (!baseUrl) return setTestError("请先填写服务地址");
    if (!modelId) return setTestError("请先填写 Model ID");

    const apiKey = form.apiKey.trim();
    const configId = !clearApiKey && editing?.hasApiKey ? editing.id : undefined;
    if (!apiKey && !configId && LLM_PROVIDER_PRESETS[provider].apiKeyRequired) {
      return setTestError(`请先填写 ${LLM_PROVIDER_PRESETS[provider].label} 的 API Key`);
    }

    setTesting(true);
    setTestError(null);
    setEditResult(null);
    try {
      const result = await testLlmModelConfig({
        provider,
        baseUrl,
        modelId,
        reasoningEffort: form.reasoningEffort,
        ...(apiKey ? { apiKey } : {}),
        ...(configId ? { configId } : {}),
      });
      setEditResult({ kind: "result", result });
    } catch (err) {
      setEditResult({ kind: "error", message: toErrorMessage(err, "测试失败，请稍后重试") });
    } finally {
      setTesting(false);
    }
  }

  /** 新增模式：逐个测试已勾选的模型，验证「地址 + Key + 这些模型」都真的能用 */
  async function handleDraftsTest() {
    if (testing) return;
    const provider = form.provider;
    const baseUrl = form.baseUrl.trim();
    if (!provider) return setTestError("请先选择供应商");
    if (!baseUrl) return setTestError("请先填写服务地址");
    if (drafts.length === 0) return setTestError("请先勾选要测试的模型");

    const apiKey = form.apiKey.trim();
    if (!apiKey && LLM_PROVIDER_PRESETS[provider].apiKeyRequired) {
      return setTestError(`请先填写 ${LLM_PROVIDER_PRESETS[provider].label} 的 API Key`);
    }

    setTesting(true);
    setTestError(null);
    setDraftResults({});
    try {
      for (const draft of drafts) {
        try {
          const result = await testLlmModelConfig({
            provider,
            baseUrl,
            modelId: draft.modelId,
            reasoningEffort: effortFor(provider, draft.modelId, models, "auto"),
            ...(apiKey ? { apiKey } : {}),
          });
          setDraftResults((prev) => ({
            ...prev,
            [draft.modelId]: { kind: "result", result },
          }));
        } catch (err) {
          setDraftResults((prev) => ({
            ...prev,
            [draft.modelId]: {
              kind: "error",
              message: toErrorMessage(err, "测试失败，请稍后重试"),
            },
          }));
        }
      }
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="space-y-4">
      <section className="glass-panel space-y-3 p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="font-serif text-lg font-medium tracking-tight">模型配置</h2>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
              选供应商、填 API Key，然后勾选一个或多个模型一起保存；同一供应商可以分多次新增，
              每次都可以用另一个 Key。配置只属于你自己，API Key 以加密形式保存，保存后不再回显。
            </p>
          </div>
          <Button type="button" size="sm" className="rounded-full" onClick={openCreate}>
            <PlusIcon aria-hidden />
            新增模型
          </Button>
        </div>

        {list.length === 0 ? (
          <p className="rounded-[var(--radius-md)] border border-dashed border-border/80 px-3 py-6 text-center text-sm text-muted-foreground">
            还没有模型。点「新增模型」，选供应商、填 API Key、勾选模型就能开始使用。
          </p>
        ) : (
          <div className="space-y-3">
            {groups.map((group) => (
              <section
                key={group.provider}
                className="rounded-[var(--radius-md)] border border-border/70 bg-card/40 p-3 sm:p-4"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <ProviderLogo provider={group.provider} className="size-4" />
                  <span className="font-medium">{LLM_PROVIDER_PRESETS[group.provider].label}</span>
                  <Badge variant="outline">
                    {group.models.length} / {LLM_MODELS_PER_PROVIDER_LIMIT} 个模型
                  </Badge>
                </div>

                <ul className="mt-3 space-y-2">
                  {group.models.map((config) => {
                    const outcome = rowResults[config.id];
                    const rowTesting = rowTestingId === config.id;
                    return (
                      <li
                        key={config.id}
                        className="rounded-[var(--radius-md)] border border-border/60 bg-background/40 px-3 py-2.5"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="truncate font-medium">{config.displayName}</span>
                              {config.isDefault && <Badge variant="secondary">默认</Badge>}
                              {config.hasApiKey ? (
                                <Badge variant="outline" className="gap-1">
                                  <KeyRoundIcon className="size-3" aria-hidden />
                                  {config.apiKeyHint ? `Key 末四位 ${config.apiKeyHint}` : "已保存 Key"}
                                </Badge>
                              ) : (
                                <Badge variant="outline">未填 Key</Badge>
                              )}
                            </div>
                            <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
                              {config.modelId}
                            </p>
                            <p className="mt-1 break-all text-xs text-muted-foreground">
                              {config.baseUrl} · 上下文 {formatContextWindowK(config.contextWindow)}{" "}
                              · 思考 {LLM_REASONING_EFFORT_LABELS[config.reasoningEffort]}
                            </p>
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="rounded-full"
                              onClick={() => void handleRowTest(config)}
                              disabled={rowTestingId !== null}
                            >
                              {rowTesting ? (
                                <Loader2Icon className="animate-spin" aria-hidden />
                              ) : (
                                <PlugZapIcon aria-hidden />
                              )}
                              {rowTesting ? "测试中…" : "测试"}
                            </Button>
                            {!config.isDefault && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="rounded-full"
                                onClick={() => void handleSetDefault(config)}
                              >
                                <StarIcon aria-hidden />
                                设为默认
                              </Button>
                            )}
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              onClick={() => openEdit(config)}
                              title="编辑这条模型"
                            >
                              <PencilIcon aria-hidden />
                              <span className="sr-only">编辑 {config.displayName}</span>
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              onClick={() => {
                                setDeleteTarget(config);
                                setDeleteError(null);
                              }}
                              title="删除这条模型"
                            >
                              <Trash2Icon aria-hidden />
                              <span className="sr-only">删除 {config.displayName}</span>
                            </Button>
                          </div>
                        </div>

                        {outcome && <TestOutcomePanel outcome={outcome} />}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        )}
      </section>

      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          if (!open && !saving) setDialogOpen(false);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{isEditing ? "编辑模型" : "新增模型"}</DialogTitle>
            <DialogDescription>
              {isEditing
                ? "一次只改这一条模型。API Key 不会回显：留空表示保持不变，需要更换时直接输入新值。"
                : "选供应商、填 API Key，然后勾选一个或多个模型一起保存；同一供应商可以分多次新增，每次都可以用另一个 Key。"}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-provider`}>供应商</Label>
              <Select
                value={form.provider || undefined}
                onValueChange={(value) => handleProviderChange(value as LlmProvider)}
              >
                <SelectTrigger id={`${id}-provider`} className="w-full">
                  <SelectValue placeholder="请选择供应商" />
                </SelectTrigger>
                <SelectContent>
                  {LLM_PROVIDER_ORDER.map((provider) => (
                    <SelectItem key={provider} value={provider}>
                      <span className="flex items-center gap-2">
                        <ProviderLogo provider={provider} />
                        {LLM_PROVIDER_PRESETS[provider].label}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {fieldErrors.provider && (
                <p className="flex items-center gap-1 text-xs text-destructive">
                  <AlertCircleIcon className="size-3.5" aria-hidden />
                  {fieldErrors.provider}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={`${id}-baseUrl`}>服务地址（baseURL）</Label>
              <Input
                id={`${id}-baseUrl`}
                value={form.baseUrl}
                inputMode="url"
                placeholder="https://api.example.com/v1"
                onChange={(event) => patch({ baseUrl: event.target.value })}
                aria-invalid={Boolean(fieldErrors.baseUrl)}
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  只填基地址，不要带 /chat/completions 等请求路径。
                </p>
                {preset?.defaultBaseUrl && form.baseUrl !== preset.defaultBaseUrl && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="rounded-full"
                    onClick={restoreDefaultBaseUrl}
                  >
                    <RotateCcwIcon aria-hidden />
                    恢复默认地址
                  </Button>
                )}
              </div>
              {fieldErrors.baseUrl && (
                <p className="flex items-center gap-1 text-xs text-destructive">
                  <AlertCircleIcon className="size-3.5" aria-hidden />
                  {fieldErrors.baseUrl}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={`${id}-apiKey`}>API Key</Label>
              <PasswordInput
                id={`${id}-apiKey`}
                value={form.apiKey}
                autoComplete="off"
                placeholder={
                  isEditing && editing.hasApiKey
                    ? editing.apiKeyHint
                      ? `已保存（末四位 ${editing.apiKeyHint}），留空表示保持不变`
                      : "已保存，留空表示保持不变"
                    : "粘贴你的 API Key"
                }
                onChange={(event) => {
                  patch({ apiKey: event.target.value });
                  setClearApiKey(false);
                }}
                aria-invalid={Boolean(fieldErrors.apiKey)}
              />
              {isEditing && editing.hasApiKey && !clearApiKey && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="rounded-full text-destructive"
                  onClick={() => {
                    setClearApiKey(true);
                    patch({ apiKey: "" });
                  }}
                >
                  清除已保存的 Key
                </Button>
              )}
              {clearApiKey && (
                <p className="text-xs text-destructive">保存后将清除已保存的 API Key。</p>
              )}
              {fieldErrors.apiKey && (
                <p className="flex items-center gap-1 text-xs text-destructive">
                  <AlertCircleIcon className="size-3.5" aria-hidden />
                  {fieldErrors.apiKey}
                </p>
              )}
            </div>

            {isEditing ? (
              <>
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label htmlFor={`${id}-modelId`}>Model ID</Label>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="rounded-full"
                      onClick={() => void handleProbe()}
                      disabled={probing || saving}
                    >
                      {probing ? (
                        <Loader2Icon className="animate-spin" aria-hidden />
                      ) : (
                        <RefreshCwIcon aria-hidden />
                      )}
                      {probing ? "拉取中…" : "拉取模型列表"}
                    </Button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Input
                      id={`${id}-modelId`}
                      value={form.modelId}
                      placeholder="deepseek-chat"
                      onChange={(event) => handleModelIdChange(event.target.value)}
                      aria-invalid={Boolean(fieldErrors.modelId)}
                      className="min-w-0 flex-1"
                    />
                    {/* 保持默认的 modal（Radix branch layer）：嵌在 Dialog 里时，
                        关闭 modal 会让 Dialog 的 focus trap 抢走焦点，导致面板一点就关。 */}
                    <Popover open={modelPickerOpen} onOpenChange={setModelPickerOpen}>
                      <PopoverTrigger asChild>
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          className="rounded-full"
                          aria-label="从模型列表中选择"
                          title="从模型列表中选择"
                        >
                          <ChevronDownIcon aria-hidden />
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent
                        ref={modelPickerRef}
                        align="end"
                        className="w-72 p-0"
                        onOpenAutoFocus={(event) => {
                          // 拦掉 Radix 的默认聚焦（它会落在容器上），改为直接聚焦搜索框
                          event.preventDefault();
                          modelPickerRef.current
                            ?.querySelector<HTMLInputElement>("[cmdk-input]")
                            ?.focus();
                        }}
                      >
                        <Command className="h-auto bg-transparent">
                          <CommandInput placeholder="搜索模型…" />
                          <CommandList className="max-h-64">
                            {models.length === 0 ? (
                              <p className="px-2 py-4 text-center text-xs leading-relaxed text-muted-foreground">
                                还没有模型列表。先点「拉取模型列表」，
                                <br />
                                拉取失败也没关系，可以直接手填 Model ID。
                              </p>
                            ) : (
                              <>
                                <CommandEmpty>没有匹配的模型，可直接在上方手填。</CommandEmpty>
                                <CommandGroup heading="供应商模型">
                                  {models.map((model) => (
                                    <CommandItem
                                      key={model.id}
                                      value={`${model.id} ${model.name ?? ""}`}
                                      onSelect={() => {
                                        handleModelIdChange(model.id);
                                        setModelPickerOpen(false);
                                      }}
                                    >
                                      <span className="truncate font-mono text-xs">{model.id}</span>
                                      {model.contextWindow && (
                                        <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                                          {formatContextWindowK(model.contextWindow)}
                                        </span>
                                      )}
                                    </CommandItem>
                                  ))}
                                </CommandGroup>
                              </>
                            )}
                          </CommandList>
                        </Command>
                      </PopoverContent>
                    </Popover>
                  </div>
                  {probeError && (
                    <p className="flex items-start gap-1 text-xs text-destructive">
                      <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                      {probeError}
                    </p>
                  )}
                  {fieldErrors.modelId && (
                    <p className="flex items-center gap-1 text-xs text-destructive">
                      <AlertCircleIcon className="size-3.5" aria-hidden />
                      {fieldErrors.modelId}
                    </p>
                  )}
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor={`${id}-displayName`}>显示名</Label>
                    <Input
                      id={`${id}-displayName`}
                      value={form.displayName}
                      placeholder="DeepSeek Chat"
                      onChange={(event) => {
                        // 一旦手动改过，就不再被 Model ID 的自动同步覆盖
                        displayNameTouchedRef.current = true;
                        patch({ displayName: event.target.value });
                      }}
                      aria-invalid={Boolean(fieldErrors.displayName)}
                    />
                    <p className="text-xs text-muted-foreground">
                      默认与 Model ID 一致，可以改成自己看得懂的名字。
                    </p>
                    {fieldErrors.displayName && (
                      <p className="flex items-center gap-1 text-xs text-destructive">
                        <AlertCircleIcon className="size-3.5" aria-hidden />
                        {fieldErrors.displayName}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor={`${id}-contextWindow`}>上下文窗口（K）</Label>
                    <Input
                      id={`${id}-contextWindow`}
                      value={form.contextWindow}
                      inputMode="numeric"
                      placeholder="128"
                      onChange={(event) => patch({ contextWindow: event.target.value })}
                      aria-invalid={Boolean(fieldErrors.contextWindow)}
                    />
                    <p className="text-xs text-muted-foreground">
                      1 K = 1024 token，只能填整数；常见值 32 / 128 / 976。
                    </p>
                    {fieldErrors.contextWindow && (
                      <p className="flex items-center gap-1 text-xs text-destructive">
                        <AlertCircleIcon className="size-3.5" aria-hidden />
                        {fieldErrors.contextWindow}
                      </p>
                    )}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-reasoningEffort`}>思考强度</Label>
                  <Select
                    value={form.reasoningEffort}
                    onValueChange={(value) =>
                      patch({ reasoningEffort: value as LlmReasoningEffort })
                    }
                  >
                    <SelectTrigger id={`${id}-reasoningEffort`} className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {reasoningOptions.map((effort) => (
                        <SelectItem key={effort} value={effort}>
                          {LLM_REASONING_EFFORT_LABELS[effort]}
                          {supportedOptions.has(effort) ? "" : "（当前模型不支持）"}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">{capability.hint}</p>
                </div>
              </>
            ) : (
              <>
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label>模型（可多选）</Label>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="rounded-full"
                      onClick={() => void handleProbe()}
                      disabled={probing || saving}
                    >
                      {probing ? (
                        <Loader2Icon className="animate-spin" aria-hidden />
                      ) : (
                        <RefreshCwIcon aria-hidden />
                      )}
                      {probing ? "拉取中…" : "拉取模型列表"}
                    </Button>
                  </div>

                  <div className="rounded-[var(--radius-md)] border border-border/70 bg-card/40 p-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs text-muted-foreground">
                        已选 {drafts.length} 个
                        {form.provider
                          ? ` · ${preset?.label} 还能新增 ${Math.max(remainingSlots, 0)} 个`
                          : ""}
                      </p>
                      {drafts.length > 0 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="rounded-full"
                          onClick={() => {
                            setDrafts([]);
                            setDraftResults({});
                          }}
                        >
                          清空
                        </Button>
                      )}
                    </div>
                    {drafts.length === 0 ? (
                      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                        还没有选模型。拉取列表后勾选，或在下方手动填写 Model ID。
                      </p>
                    ) : (
                      <ul className="mt-2 space-y-1.5">
                        {drafts.map((draft) => {
                          const outcome = draftResults[draft.modelId];
                          return (
                            <li
                              key={draft.modelId}
                              className="rounded-[var(--radius-md)] border border-border/60 bg-background/40 px-2.5 py-2"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="min-w-0 flex-1 truncate font-mono text-xs">
                                  {draft.modelId}
                                </span>
                                <span className="shrink-0 text-xs text-muted-foreground">
                                  {draft.contextWindow
                                    ? formatContextWindowK(draft.contextWindow)
                                    : `${defaultContextWindow.trim() || "?"}K（默认）`}
                                </span>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-sm"
                                  onClick={() => removeDraft(draft.modelId)}
                                  title={`移除 ${draft.modelId}`}
                                >
                                  <XIcon aria-hidden />
                                  <span className="sr-only">移除 {draft.modelId}</span>
                                </Button>
                              </div>
                              {outcome && <TestOutcomePanel outcome={outcome} />}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                    {form.provider && remainingSlots <= 0 && (
                      <p className="mt-2 flex items-start gap-1 text-xs leading-relaxed text-destructive">
                        <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                        {preset?.label} 已保存 {LLM_MODELS_PER_PROVIDER_LIMIT}{" "}
                        个模型，名额已满；请先删除不需要的模型，或换用另一个 Key 时先腾出名额。
                      </p>
                    )}
                  </div>

                  {models.length > 0 && (
                    <div className="rounded-[var(--radius-md)] border border-border/70 bg-card/40 p-2.5">
                      <Input
                        value={modelFilter}
                        onChange={(event) => setModelFilter(event.target.value)}
                        placeholder="筛选模型…"
                        className="h-8"
                      />
                      <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto">
                        {filteredModels.map((model) => {
                          const checked = selectedIds.has(model.id);
                          const disabled = !checked && drafts.length >= remainingSlots;
                          return (
                            <li key={model.id}>
                              <label className="flex cursor-pointer items-center gap-2 rounded-[var(--radius-md)] px-2 py-1.5 hover:bg-muted/50">
                                <input
                                  type="checkbox"
                                  className="size-4"
                                  checked={checked}
                                  disabled={disabled}
                                  onChange={() => toggleDraft(model)}
                                />
                                <span className="min-w-0 flex-1 truncate font-mono text-xs">
                                  {model.id}
                                </span>
                                {model.contextWindow && (
                                  <span className="shrink-0 text-xs text-muted-foreground">
                                    {formatContextWindowK(model.contextWindow)}
                                  </span>
                                )}
                              </label>
                            </li>
                          );
                        })}
                        {filteredModels.length === 0 && (
                          <li className="px-2 py-3 text-center text-xs text-muted-foreground">
                            没有匹配的模型，可以在下方手动填写 Model ID。
                          </li>
                        )}
                      </ul>
                    </div>
                  )}

                  <div className="flex items-center gap-1.5">
                    <Input
                      value={manualModelId}
                      placeholder="或手动填写 Model ID"
                      className="min-w-0 flex-1"
                      onChange={(event) => setManualModelId(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          addManualDraft();
                        }
                      }}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="rounded-full"
                      onClick={addManualDraft}
                      disabled={drafts.length >= remainingSlots}
                    >
                      <PlusIcon aria-hidden />
                      添加
                    </Button>
                  </div>

                  {probeError && (
                    <p className="flex items-start gap-1 text-xs text-destructive">
                      <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                      {probeError}
                    </p>
                  )}
                  {fieldErrors.models && (
                    <p className="flex items-center gap-1 text-xs text-destructive">
                      <AlertCircleIcon className="size-3.5" aria-hidden />
                      {fieldErrors.models}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-defaultContextWindow`}>默认上下文窗口（K）</Label>
                  <Input
                    id={`${id}-defaultContextWindow`}
                    value={defaultContextWindow}
                    inputMode="numeric"
                    placeholder={DEFAULT_CONTEXT_WINDOW_K}
                    onChange={(event) => setDefaultContextWindow(event.target.value)}
                    aria-invalid={Boolean(fieldErrors.contextWindow)}
                  />
                  <p className="text-xs text-muted-foreground">
                    供应商没有返回上下文窗口的模型用这个值；显示名与思考强度按模型自动设定，
                    保存后可以逐条修改。
                  </p>
                  {fieldErrors.contextWindow && (
                    <p className="flex items-center gap-1 text-xs text-destructive">
                      <AlertCircleIcon className="size-3.5" aria-hidden />
                      {fieldErrors.contextWindow}
                    </p>
                  )}
                </div>
              </>
            )}

            <div className="flex items-center justify-between gap-3 rounded-[var(--radius-md)] border border-border/70 bg-card/40 px-3 py-2.5">
              <div>
                <Label htmlFor={`${id}-isDefault`} className="text-sm">
                  {isEditing ? "设为默认配置" : "把第一个模型设为默认"}
                </Label>
                <p className="text-xs text-muted-foreground">
                  设为默认后，调用 AI 功能时会优先用它。
                </p>
              </div>
              <Switch
                id={`${id}-isDefault`}
                size="sm"
                checked={form.isDefault}
                onCheckedChange={(checked) => patch({ isDefault: checked })}
              />
            </div>

            <div className="rounded-[var(--radius-md)] border border-border/70 bg-card/40 px-3 py-2.5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium">测试可用性</p>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {isEditing
                      ? "用当前填写的地址、Key 与模型向上游发一次最小对话请求，不会保存任何内容。"
                      : "逐个测试已勾选的模型，确认地址与 Key 真的能用；不会保存任何内容。"}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="rounded-full"
                  onClick={() => void (isEditing ? handleEditTest() : handleDraftsTest())}
                  disabled={testing || saving}
                >
                  {testing ? (
                    <Loader2Icon className="animate-spin" aria-hidden />
                  ) : (
                    <PlugZapIcon aria-hidden />
                  )}
                  {testing ? "测试中…" : isEditing ? "测试" : "测试已选模型"}
                </Button>
              </div>
              {testError && (
                <p
                  role="alert"
                  className="mt-2 flex items-start gap-1.5 text-xs leading-relaxed text-destructive"
                >
                  <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  {testError}
                </p>
              )}
              {isEditing && editResult && <TestOutcomePanel outcome={editResult} />}
            </div>

            {error && (
              <p
                role="alert"
                className="flex items-start gap-1.5 text-sm leading-relaxed text-destructive"
              >
                <AlertCircleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
                {error}
              </p>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                className="rounded-full"
                onClick={() => setDialogOpen(false)}
                disabled={saving}
              >
                取消
              </Button>
              <Button type="submit" className="rounded-full" disabled={saving}>
                {saving ? (
                  <Loader2Icon className="animate-spin" aria-hidden />
                ) : (
                  <SaveIcon aria-hidden />
                )}
                {saving ? "保存中…" : isEditing ? "保存" : `保存 ${drafts.length} 个模型`}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open && !deleting) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia>
              <Trash2Icon aria-hidden />
            </AlertDialogMedia>
            <AlertDialogTitle>删除「{deleteTarget?.displayName}」？</AlertDialogTitle>
            <AlertDialogDescription>
              删除后该模型的 API Key 与参数一并清除，不可撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>

          {deleteError && (
            <p
              role="alert"
              className="rounded-[var(--radius-md)] border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs leading-relaxed text-destructive"
            >
              {deleteError}
            </p>
          )}

          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deleting}
              onClick={(event) => {
                event.preventDefault();
                void handleDelete();
              }}
            >
              {deleting ? "删除中…" : "确认删除"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/**
 * 测试结论面板：成功给耗时、模型与回复摘要；失败给上游状态码与原因。
 * 不引入新的语义色：成功用默认前景，失败用 destructive。
 */
function TestOutcomePanel({ outcome }: { outcome: TestOutcome }) {
  if (outcome.kind === "error") {
    return (
      <p
        role="status"
        className="mt-2 flex items-start gap-1.5 rounded-[var(--radius-md)] border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-xs leading-relaxed text-destructive"
      >
        <CircleXIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        {outcome.message}
      </p>
    );
  }

  const { result } = outcome;
  if (!result.ok) {
    return (
      <p
        role="status"
        className="mt-2 flex items-start gap-1.5 rounded-[var(--radius-md)] border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-xs leading-relaxed text-destructive"
      >
        <CircleXIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <span>
          不可用{result.status !== null ? `（HTTP ${result.status}）` : ""}：{result.message}
          <span className="text-muted-foreground"> · 耗时 {result.latencyMs} ms</span>
        </span>
      </p>
    );
  }

  const totalTokens = result.usage?.totalTokens ?? null;
  return (
    <div
      role="status"
      className="mt-2 rounded-[var(--radius-md)] border border-border/70 bg-background/60 px-2.5 py-2 text-xs leading-relaxed"
    >
      <p className="flex flex-wrap items-center gap-1.5">
        <CircleCheckIcon className="size-3.5 shrink-0" aria-hidden />
        <span className="font-medium">可用</span>
        <span className="text-muted-foreground">
          {result.latencyMs} ms
          {result.model ? ` · ${result.model}` : ""}
          {totalTokens !== null ? ` · ${totalTokens} token` : ""}
        </span>
      </p>
      {result.content && (
        <p className="mt-1 break-words text-muted-foreground">回复：{result.content}</p>
      )}
      {result.sentReasoningEffort && (
        <p className="mt-1 text-muted-foreground">
          本次下发的思考档位：{LLM_REASONING_EFFORT_LABELS[result.sentReasoningEffort]}
        </p>
      )}
    </div>
  );
}

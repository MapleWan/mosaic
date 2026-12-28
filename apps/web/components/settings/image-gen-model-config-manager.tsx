"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircleIcon,
  CircleCheckIcon,
  CircleXIcon,
  ExternalLinkIcon,
  KeyRoundIcon,
  Loader2Icon,
  PencilIcon,
  PlugZapIcon,
  PlusIcon,
  RotateCcwIcon,
  SaveIcon,
  StarIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";

import { ProviderLogo } from "@/components/brand/provider-logo";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { Switch } from "@/components/ui/switch";
import { ApiClientError, toErrorMessage } from "@/lib/api/client";
import {
  createImageGenModelConfigs,
  deleteImageGenModelConfig,
  testImageGenModelConfig,
  updateImageGenModelConfig,
} from "@/lib/api/image-gen-model-configs";
import {
  IMAGE_GEN_MODELS_PER_PROVIDER_LIMIT,
  IMAGE_GEN_MODEL_CANDIDATES,
  IMAGE_GEN_PROVIDER_ORDER,
  IMAGE_GEN_PROVIDER_PRESETS,
  type ImageGenModelConfigDto,
  type ImageGenModelTestResultDto,
  type ImageGenProvider,
} from "@maple/shared";

/** 一条模型的可改字段（新增时只有供应商 / 地址 / Key 生效） */
type FormState = {
  provider: ImageGenProvider;
  baseUrl: string;
  apiKey: string;
  modelId: string;
  displayName: string;
  isDefault: boolean;
};

type FieldName = "provider" | "baseUrl" | "apiKey" | "modelId" | "displayName" | "models";

type FieldErrors = Partial<Record<FieldName, string>>;

/** 新增时勾选中的一个模型 */
type ModelDraft = { modelId: string };

/** 一次测试的结局：要么拿到上游的真实结果，要么请求本身没发出去 */
type TestOutcome =
  | { kind: "result"; result: ImageGenModelTestResultDto }
  | { kind: "error"; message: string };

/** 按供应商分组（同一供应商下可以有多个不同 Key / 地址的模型） */
type ProviderGroup = { provider: ImageGenProvider; models: ImageGenModelConfigDto[] };

const MODEL_ID_PATTERN = /^[A-Za-z0-9._:\-/]+$/;

/** 目前只开放 MiniMax：供应商与默认地址固定，不需要用户选 */
const PROVIDER: ImageGenProvider = "minimax";
const PRESET = IMAGE_GEN_PROVIDER_PRESETS[PROVIDER];

function emptyForm(): FormState {
  return {
    provider: PROVIDER,
    baseUrl: PRESET.defaultBaseUrl ?? "",
    apiKey: "",
    modelId: "",
    displayName: "",
    isDefault: false,
  };
}

function formFromConfig(config: ImageGenModelConfigDto): FormState {
  return {
    provider: config.provider,
    baseUrl: config.baseUrl,
    apiKey: "",
    modelId: config.modelId,
    displayName: config.displayName,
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

type ImageGenModelConfigManagerProps = {
  /** 首屏由服务端取好，客户端只做写操作后的本地更新 */
  items: ImageGenModelConfigDto[];
};

/**
 * 用户级文生图模型配置管理。
 *
 * - 只有一个「新增模型」入口：填地址与 API Key → 勾选一个或多个模型 → 保存（供应商固定为 MiniMax）；
 * - MiniMax 原生端点没有 /models 列表可拉：候选清单来自 shared 的 IMAGE_GEN_MODEL_CANDIDATES，
 *   新模型可以手填 Model ID，不拦截保存；
 * - 可以分多次新增，每次都可以填另一个 Key；列表按供应商分组展示；
 * - 编辑一次只改一条模型，不波及其他模型；
 * - API Key 一律不回显：编辑时留空表示保持不变；MiniMax 必须留有 Key，所以不提供「清除」；
 * - 列表与表单都能直接测试：服务端向上游真实生成一张图（消耗一次生图额度），只回结果，不落库。
 */
export function ImageGenModelConfigManager({ items }: ImageGenModelConfigManagerProps) {
  const router = useRouter();
  const id = React.useId();

  const [list, setList] = React.useState<ImageGenModelConfigDto[]>(items);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<ImageGenModelConfigDto | null>(null);
  const [form, setForm] = React.useState<FormState>(emptyForm);
  const [baseline, setBaseline] = React.useState<FormState>(emptyForm);
  const [fieldErrors, setFieldErrors] = React.useState<FieldErrors>({});
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  /**
   * 显示名是否被用户手动改过。
   * 用 ref 而不是 state：改 Model ID 时要在同一次 setForm 里判断，不能读到上一帧的值。
   */
  const displayNameTouchedRef = React.useRef(false);

  /** 新增模式：已勾选的模型与手填输入 */
  const [drafts, setDrafts] = React.useState<ModelDraft[]>([]);
  const [manualModelId, setManualModelId] = React.useState("");

  /** 测试状态：表单（编辑单条 / 新增批量）与列表逐条 */
  const [testing, setTesting] = React.useState(false);
  const [testError, setTestError] = React.useState<string | null>(null);
  const [editResult, setEditResult] = React.useState<TestOutcome | null>(null);
  const [draftResults, setDraftResults] = React.useState<Record<string, TestOutcome>>({});
  const [rowTestingId, setRowTestingId] = React.useState<string | null>(null);
  const [rowResults, setRowResults] = React.useState<Record<string, TestOutcome>>({});

  const [deleteTarget, setDeleteTarget] = React.useState<ImageGenModelConfigDto | null>(null);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);
  const [deleting, setDeleting] = React.useState(false);

  const preset = PRESET;
  const isEditing = editing !== null;

  /** 按供应商分组，组内保持服务端给的顺序（默认项在前） */
  const groups = React.useMemo<ProviderGroup[]>(() => {
    const map = new Map<ImageGenProvider, ImageGenModelConfigDto[]>();
    for (const config of list) {
      const bucket = map.get(config.provider);
      if (bucket) bucket.push(config);
      else map.set(config.provider, [config]);
    }
    return IMAGE_GEN_PROVIDER_ORDER.filter((provider) => map.has(provider)).map((provider) => ({
      provider,
      models: map.get(provider)!,
    }));
  }, [list]);

  /** 当前供应商已保存的模型数与剩余名额 */
  const existingCount = React.useMemo(
    () => (form.provider ? list.filter((item) => item.provider === form.provider).length : 0),
    [list, form.provider],
  );
  const remainingSlots = IMAGE_GEN_MODELS_PER_PROVIDER_LIMIT - existingCount;

  const selectedIds = React.useMemo(() => new Set(drafts.map((draft) => draft.modelId)), [drafts]);

  function patch(next: Partial<FormState>) {
    setForm((prev) => ({ ...prev, ...next }));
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
    setFieldErrors({});
    setError(null);
    setDrafts([]);
    setManualModelId("");
    displayNameTouchedRef.current = false;
    resetTest();
    setDialogOpen(true);
  }

  function openEdit(config: ImageGenModelConfigDto) {
    const next = formFromConfig(config);
    setEditing(config);
    setForm(next);
    setBaseline(next);
    setFieldErrors({});
    setError(null);
    // 旧配置的显示名若已被人工命名过（与 Model ID 不同），后续改 Model ID 时不再覆盖它
    displayNameTouchedRef.current =
      config.displayName.trim() !== "" && config.displayName.trim() !== config.modelId.trim();
    resetTest();
    setDialogOpen(true);
  }

  /** 恢复供应商的官方默认地址 */
  function restoreDefaultBaseUrl() {
    if (!preset?.defaultBaseUrl) return;
    patch({ baseUrl: preset.defaultBaseUrl });
  }

  /** 改 Model ID（编辑模式）：显示名默认跟随，用户手动改过就不再覆盖 */
  function handleModelIdChange(nextModelId: string) {
    setForm((prev) => {
      const next: FormState = { ...prev, modelId: nextModelId };
      if (!displayNameTouchedRef.current) {
        next.displayName = nextModelId.trim();
      }
      return next;
    });
  }

  /** 勾选 / 取消勾选候选模型（新增模式） */
  function toggleDraft(modelId: string) {
    setDrafts((prev) => {
      if (prev.some((draft) => draft.modelId === modelId)) {
        return prev.filter((draft) => draft.modelId !== modelId);
      }
      if (prev.length >= remainingSlots) return prev;
      return [...prev, { modelId }];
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

  /** 手动添加一个不在候选清单里的 Model ID（新增模式） */
  function addManualDraft() {
    const modelId = manualModelId.trim();
    const fail = (message: string) => setFieldErrors((prev) => ({ ...prev, models: message }));
    if (!modelId) return fail("请填写 Model ID");
    if (!MODEL_ID_PATTERN.test(modelId)) return fail("Model ID 仅允许字母、数字与 . _ : - /");
    if (selectedIds.has(modelId)) return fail(`已经选过 ${modelId}`);
    if (drafts.length >= remainingSlots) {
      return fail(`该供应商最多还能新增 ${Math.max(remainingSlots, 0)} 个模型`);
    }
    setDrafts((prev) => [...prev, { modelId }]);
    setManualModelId("");
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next.models;
      return next;
    });
  }

  function validate(): FieldErrors {
    const errors: FieldErrors = {};
    if (!form.baseUrl.trim()) errors.baseUrl = "请填写服务地址";

    if (!isEditing) {
      // 新增：一次提交一批模型，Key 必须现填（同一供应商可以分多次用不同 Key 新增）
      if (drafts.length === 0) {
        errors.models = "请至少选择一个模型";
      } else if (drafts.length > remainingSlots) {
        errors.models = `${preset?.label ?? "该供应商"} 最多还能新增 ${Math.max(remainingSlots, 0)} 个模型`;
      }
      if (preset?.apiKeyRequired && !form.apiKey.trim()) {
        errors.apiKey = `${preset.label} 需要填写 API Key`;
      }
      return errors;
    }

    if (!form.modelId.trim()) errors.modelId = "请填写 Model ID";
    if (!form.displayName.trim()) errors.displayName = "请填写显示名";
    if (preset.apiKeyRequired) {
      // 编辑时留空表示保留原 Key；MiniMax 必须有 Key，所以「原来就没有」时必须现填
      const hasKey = editing.hasApiKey || Boolean(form.apiKey.trim());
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
        if (form.baseUrl.trim() !== baseline.baseUrl.trim()) {
          payload.baseUrl = form.baseUrl.trim();
        }
        if (form.modelId.trim() !== baseline.modelId.trim()) {
          payload.modelId = form.modelId.trim();
        }
        if (form.displayName.trim() !== baseline.displayName.trim()) {
          payload.displayName = form.displayName.trim();
        }
        if (form.isDefault !== baseline.isDefault) {
          payload.isDefault = form.isDefault;
        }
        // MiniMax 必须留有 Key：填了新值才提交，留空一律不发（服务端不允许清除）
        if (form.apiKey.trim()) {
          payload.apiKey = form.apiKey.trim();
        }

        const updated = await updateImageGenModelConfig(editing.id, payload);
        setList((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
        toast.success("模型配置已保存");
      } else {
        const created = await createImageGenModelConfigs({
          provider: PROVIDER,
          baseUrl: form.baseUrl.trim(),
          isDefault: form.isDefault,
          ...(form.apiKey.trim() ? { apiKey: form.apiKey.trim() } : {}),
          models: drafts.map((draft) => ({
            modelId: draft.modelId,
            // 显示名默认与 Model ID 一致，保存后可以逐条改
            displayName: draft.modelId,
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
      await deleteImageGenModelConfig(deleteTarget.id);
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
  async function handleSetDefault(config: ImageGenModelConfigDto) {
    try {
      const updated = await updateImageGenModelConfig(config.id, { isDefault: true });
      setList((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : { ...item, isDefault: false })),
      );
      toast.success(`「${updated.displayName}」已设为默认`);
      router.refresh();
    } catch (err) {
      toast.error(toErrorMessage(err, "设置默认失败，请稍后重试"));
    }
  }

  /** 列表里点「测试」：用该条配置已保存的凭据直接测，不必先打开表单 */
  async function handleRowTest(config: ImageGenModelConfigDto) {
    if (rowTestingId) return;
    setRowTestingId(config.id);
    try {
      const result = await testImageGenModelConfig({
        provider: config.provider,
        baseUrl: config.baseUrl,
        modelId: config.modelId,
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
    if (!baseUrl) return setTestError("请先填写服务地址");
    if (!modelId) return setTestError("请先填写 Model ID");

    const apiKey = form.apiKey.trim();
    const configId = editing?.hasApiKey ? editing.id : undefined;
    if (!apiKey && !configId && IMAGE_GEN_PROVIDER_PRESETS[provider].apiKeyRequired) {
      return setTestError(`请先填写 ${IMAGE_GEN_PROVIDER_PRESETS[provider].label} 的 API Key`);
    }

    setTesting(true);
    setTestError(null);
    setEditResult(null);
    try {
      const result = await testImageGenModelConfig({
        provider,
        baseUrl,
        modelId,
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
    if (!baseUrl) return setTestError("请先填写服务地址");
    if (drafts.length === 0) return setTestError("请先勾选要测试的模型");

    const apiKey = form.apiKey.trim();
    if (!apiKey && IMAGE_GEN_PROVIDER_PRESETS[provider].apiKeyRequired) {
      return setTestError(`请先填写 ${IMAGE_GEN_PROVIDER_PRESETS[provider].label} 的 API Key`);
    }

    setTesting(true);
    setTestError(null);
    setDraftResults({});
    try {
      for (const draft of drafts) {
        try {
          const result = await testImageGenModelConfig({
            provider,
            baseUrl,
            modelId: draft.modelId,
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
            <h2 className="font-serif text-lg font-medium tracking-tight">文生图模型配置</h2>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
              填 API Key，然后勾选一个或多个生图模型一起保存；同一供应商可以分多次新增，
              每次都可以用另一个 Key。「测试」会真实生成一张图（消耗一次生图额度），用来确认 Key 与模型真的可用。
            </p>
          </div>
          <Button type="button" size="sm" className="rounded-full" onClick={openCreate}>
            <PlusIcon aria-hidden />
            新增模型
          </Button>
        </div>

        {list.length === 0 ? (
          <p className="rounded-[var(--radius-md)] border border-dashed border-border/80 px-3 py-6 text-center text-sm text-muted-foreground">
            还没有文生图模型。点「新增模型」，填 API Key、勾选模型就能开始使用。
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
                  <span className="font-medium">
                    {IMAGE_GEN_PROVIDER_PRESETS[group.provider].label}
                  </span>
                  <Badge variant="outline">
                    {group.models.length} / {IMAGE_GEN_MODELS_PER_PROVIDER_LIMIT} 个模型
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
                                  {config.apiKeyHint
                                    ? `Key 末四位 ${config.apiKeyHint}`
                                    : "已保存 Key"}
                                </Badge>
                              ) : (
                                <Badge variant="outline">未填 Key</Badge>
                              )}
                            </div>
                            <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
                              {config.modelId}
                            </p>
                            <p className="mt-1 break-all text-xs text-muted-foreground">
                              {config.baseUrl}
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
            <DialogTitle>{isEditing ? "编辑文生图模型" : "新增文生图模型"}</DialogTitle>
            <DialogDescription>
              {isEditing
                ? "一次只改这一条模型。API Key 不会回显：留空表示保持不变，需要更换时直接输入新值。"
                : "填 API Key，然后勾选一个或多个模型一起保存；可以分多次新增，每次都可以用另一个 Key。"}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label>供应商</Label>
              <p className="flex items-center gap-2 text-sm">
                <ProviderLogo provider={PROVIDER} className="size-4" />
                {preset.label}
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">{preset.hint}</p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={`${id}-baseUrl`}>服务地址（baseURL）</Label>
              <Input
                id={`${id}-baseUrl`}
                value={form.baseUrl}
                inputMode="url"
                placeholder={preset.defaultBaseUrl ?? ""}
                onChange={(event) => patch({ baseUrl: event.target.value })}
                aria-invalid={Boolean(fieldErrors.baseUrl)}
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  只填基地址（…/v1），不要带 /image_generation 等请求路径。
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
                onChange={(event) => patch({ apiKey: event.target.value })}
                aria-invalid={Boolean(fieldErrors.apiKey)}
              />
              {isEditing && editing.hasApiKey && (
                <p className="text-xs text-muted-foreground">
                  需要换 Key 时直接输入新值覆盖；MiniMax 必须保留 API Key。
                </p>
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
                  <Label htmlFor={`${id}-modelId`}>Model ID</Label>
                  <Input
                    id={`${id}-modelId`}
                    value={form.modelId}
                    list={`${id}-model-candidates`}
                    placeholder="image-01"
                    onChange={(event) => handleModelIdChange(event.target.value)}
                    aria-invalid={Boolean(fieldErrors.modelId)}
                  />
                  <datalist id={`${id}-model-candidates`}>
                    {IMAGE_GEN_MODEL_CANDIDATES.map((candidate) => (
                      <option key={candidate.id} value={candidate.id}>
                        {candidate.description}
                      </option>
                    ))}
                  </datalist>
                  {fieldErrors.modelId && (
                    <p className="flex items-center gap-1 text-xs text-destructive">
                      <AlertCircleIcon className="size-3.5" aria-hidden />
                      {fieldErrors.modelId}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-displayName`}>显示名</Label>
                  <Input
                    id={`${id}-displayName`}
                    value={form.displayName}
                    onChange={(event) => {
                      displayNameTouchedRef.current = true;
                      patch({ displayName: event.target.value });
                    }}
                    aria-invalid={Boolean(fieldErrors.displayName)}
                  />
                  {fieldErrors.displayName && (
                    <p className="flex items-center gap-1 text-xs text-destructive">
                      <AlertCircleIcon className="size-3.5" aria-hidden />
                      {fieldErrors.displayName}
                    </p>
                  )}
                </div>
              </>
            ) : (
              <div className="space-y-2">
                <Label>模型（可多选）</Label>

                <div className="rounded-[var(--radius-md)] border border-border/70 bg-card/40 p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-muted-foreground">
                      已选 {drafts.length} 个 · {preset.label} 还能新增{" "}
                      {Math.max(remainingSlots, 0)} 个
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
                  {drafts.length > 0 && (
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
                  {remainingSlots <= 0 && (
                    <p className="mt-2 flex items-start gap-1 text-xs leading-relaxed text-destructive">
                      <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                      {preset.label} 已保存 {IMAGE_GEN_MODELS_PER_PROVIDER_LIMIT}{" "}
                      个模型，名额已满；请先删除不需要的模型。
                    </p>
                  )}
                </div>

                <div className="rounded-[var(--radius-md)] border border-border/70 bg-card/40 p-2.5">
                  <p className="text-xs text-muted-foreground">
                    MiniMax 官方生图模型（新模型可在下方手填 Model ID）：
                  </p>
                  <ul className="mt-2 space-y-1">
                    {IMAGE_GEN_MODEL_CANDIDATES.map((candidate) => {
                      const checked = selectedIds.has(candidate.id);
                      const disabled = !checked && drafts.length >= remainingSlots;
                      return (
                        <li key={candidate.id}>
                          <label className="flex cursor-pointer items-center gap-2 rounded-[var(--radius-md)] px-2 py-1.5 hover:bg-muted/50">
                            <input
                              type="checkbox"
                              className="size-4"
                              checked={checked}
                              disabled={disabled}
                              onChange={() => toggleDraft(candidate.id)}
                            />
                            <span className="min-w-0 flex-1 truncate font-mono text-xs">
                              {candidate.id}
                            </span>
                            <span className="shrink-0 text-xs text-muted-foreground">
                              {candidate.description}
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                </div>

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

                {fieldErrors.models && (
                  <p className="flex items-center gap-1 text-xs text-destructive">
                    <AlertCircleIcon className="size-3.5" aria-hidden />
                    {fieldErrors.models}
                  </p>
                )}
                <p className="text-xs text-muted-foreground">
                  显示名默认与 Model ID 一致，保存后可以逐条修改。
                </p>
              </div>
            )}

            <div className="flex items-center justify-between gap-3 rounded-[var(--radius-md)] border border-border/70 bg-card/40 px-3 py-2.5">
              <div>
                <Label htmlFor={`${id}-isDefault`} className="text-sm">
                  {isEditing ? "设为默认配置" : "把第一个模型设为默认"}
                </Label>
                <p className="text-xs text-muted-foreground">
                  设为默认后，调用文生图能力时会优先用它。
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
                      ? "用当前填写的地址、Key 与模型真实生成一张图（消耗一次生图额度），不会保存任何内容。"
                      : "逐个测试已勾选的模型，每个都会真实生成一张图（消耗生图额度）；不会保存任何内容。"}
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
                // 受控弹窗：删除成功后才由 handleDelete 关闭，保存中不让它提前关掉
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
 * 测试结论面板：成功给耗时与生成图片的临时链接；失败给上游状态码与原因。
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
        </span>
      </p>
      {result.imageUrl ? (
        <p className="mt-1">
          <a
            href={result.imageUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline"
          >
            <ExternalLinkIcon className="size-3" aria-hidden />
            查看测试生成的图片
          </a>
          <span className="text-muted-foreground">（临时链接，约 24 小时后失效）</span>
        </p>
      ) : (
        <p className="mt-1 text-muted-foreground">
          上游只返回了 base64 图片数据，没有可预览的链接，但「能出图」已确认。
        </p>
      )}
    </div>
  );
}
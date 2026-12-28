"use client";

import * as React from "react";
import {
  CheckIcon,
  FolderGit2Icon,
  Loader2Icon,
  PencilIcon,
  TerminalIcon,
  UserIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";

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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  CategoryBadge,
  GENERATION_METHOD_ICON,
  GENERATION_METHOD_LABEL,
  SCOPE_LABEL,
  StatusBadge,
  VersionBadge,
  parseTags,
} from "./asset-meta";
import { toErrorMessage } from "@/lib/api/client";
import { createAsset, updateAsset } from "@/lib/api/assets";
import { formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";
import type {
  AssetDto,
  AssetScope,
  AssetType,
  CreateAssetInput,
  MemoryCategory,
  UpdateAssetInput,
} from "@maple/shared";
import { MAX_ASSET_CONTENT_LENGTH, MAX_MEMORY_TITLE_LENGTH } from "@maple/shared";

export type AssetEditorMode = "view" | "edit";

type AssetEditorProps = {
  /** 待查看 / 编辑的资产；为 null 时弹窗关闭 */
  asset: AssetDto | null;
  /** 新建模式下的资产类型（仅 memory / rule）；非空即打开「新建」弹窗（与 asset 互斥） */
  createType?: Exclude<AssetType, "skill"> | null;
  /** 打开时的初始态：查看（默认）或直接编辑；仅 asset 非空时生效 */
  initialMode?: AssetEditorMode;
  /** 查看态里当前资产的确认 / 丢弃操作中（禁用按钮、禁止点外关闭） */
  busy?: boolean;
  onClose: () => void;
  /** 保存成功后回调（新建时回传刚创建的资产，便于跳转 / 刷新列表） */
  onSaved: (saved: AssetDto) => void;
  /** 查看态里直接确认（仅 pending 资产展示） */
  onConfirm?: (asset: AssetDto) => void;
  /** 查看态里直接丢弃（仅 pending 资产展示） */
  onDiscard?: (asset: AssetDto) => void;
};

type FormState = {
  title: string;
  content: string;
  category: MemoryCategory | "";
  scope: AssetScope;
  tags: string;
};

const EMPTY_FORM: FormState = { title: "", content: "", category: "", scope: "user", tags: "" };

const TYPE_LABEL: Record<AssetType, string> = {
  memory: "记忆",
  rule: "规则",
  skill: "技能",
};

function toForm(asset: AssetDto): FormState {
  return {
    title: asset.title ?? "",
    content: asset.content ?? "",
    category: asset.category ?? "",
    scope: asset.scope,
    tags: asset.tags ?? "",
  };
}

/**
 * 资产查看 / 编辑 / 新建弹窗：标题 / 正文（Markdown）/ 类别（记忆专有）/ scope / 标签。
 *
 * 受控于父级：
 * - asset 非空默认进入「查看态」——完整正文（含待确认资产的原始素材对照）、
 *   tags、来源 / 作用域 / 时间等元信息，pending 资产可直接确认 / 丢弃，也能一键切到编辑；
 * - 查看态点「编辑」进入编辑态（PATCH /assets/:id），保存后回到查看态展示更新结果，
 *   由查看态进入的取消退回查看态而非关闭弹窗；由父级直接以 edit 打开时取消即关闭；
 * - createType 非空为新建（POST /assets，sourceHarness 记为 web），保存成功后回调
 *   onSaved 并关闭。
 *
 * 仅 memory / rule 走弹窗查看、编辑与新建：skill 是目录型资产（SKILL.md + 附属文件），
 * 编辑走 /assets/skills/:id 全页编辑器，新建只支持在列表页导入 zip / 技能文件夹。
 */
export function AssetEditor({
  asset,
  createType = null,
  initialMode = "edit",
  busy = false,
  onClose,
  onSaved,
  onConfirm,
  onDiscard,
}: AssetEditorProps) {
  const id = React.useId();
  const [form, setForm] = React.useState<FormState>(() => (asset ? toForm(asset) : EMPTY_FORM));
  /** 当前资产的本地副本：保存后立刻用新值渲染查看态，不依赖父级同步刷新引用 */
  const [current, setCurrent] = React.useState<AssetDto | null>(asset);
  const [mode, setMode] = React.useState<AssetEditorMode>(asset ? initialMode : "edit");
  /** 这次编辑是否由查看态进入：取消时退回查看态，而不是关闭弹窗 */
  const [fromView, setFromView] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // 切换资产 / 打开新建弹窗时同步重置：在渲染期完成，避免先闪一帧旧的编辑态再被 effect 刷回查看态
  // （同一 id 的引用刷新不重置，所以保存后的本地副本不会被父级回写覆盖）
  const sessionKey = asset ? `asset:${asset.id}` : createType ? `create:${createType}` : null;
  const [session, setSession] = React.useState<string | null>(sessionKey);
  if (session !== sessionKey) {
    setSession(sessionKey);
    if (asset) {
      setCurrent(asset);
      setForm(toForm(asset));
      setMode(initialMode);
      setFromView(false);
      setError(null);
    } else if (createType) {
      setCurrent(null);
      setForm(EMPTY_FORM);
      setMode("edit");
      setFromView(false);
      setError(null);
    }
  }

  const open = asset !== null || createType !== null;
  const isCreate = asset === null && createType !== null;
  const activeAsset = isCreate ? null : current;
  const effectiveType = activeAsset?.type ?? createType ?? null;
  const typeLabel = effectiveType ? TYPE_LABEL[effectiveType] : "资产";
  const isMemory = effectiveType === "memory";
  const showView = !isCreate && activeAsset !== null && mode === "view";
  const contentInvalid = form.content.trim().length === 0;
  const contentTooLong = form.content.length > MAX_ASSET_CONTENT_LENGTH;

  function beginEdit() {
    if (!activeAsset) return;
    setForm(toForm(activeAsset));
    setError(null);
    setFromView(true);
    setMode("edit");
  }

  function cancelEdit() {
    if (fromView && activeAsset) {
      setForm(toForm(activeAsset));
      setError(null);
      setFromView(false);
      setMode("view");
      return;
    }
    onClose();
  }

  async function handleSave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!open || saving || contentInvalid || contentTooLong) return;

    setSaving(true);
    setError(null);
    try {
      const title = form.title.trim();
      const tags = form.tags.trim();
      const category = isMemory && form.category ? (form.category as MemoryCategory) : undefined;

      if (isCreate && createType) {
        const input: CreateAssetInput = {
          type: createType,
          title,
          content: form.content,
          scope: form.scope,
          tags,
          sourceHarness: "web",
          ...(category ? { category } : {}),
        };
        const created = await createAsset(input);
        toast.success(`已创建${typeLabel}`);
        onSaved(created);
        onClose();
      } else if (activeAsset) {
        const input: UpdateAssetInput = {
          title,
          content: form.content,
          scope: form.scope,
          tags,
          ...(category ? { category } : {}),
        };
        const updated = await updateAsset(activeAsset.id, input);
        toast.success("资产已更新");
        onSaved(updated);
        setCurrent(updated);
        setForm(toForm(updated));
        setFromView(false);
        setMode("view");
      }
    } catch (err) {
      setError(toErrorMessage(err, isCreate ? "创建失败，请稍后重试" : "保存失败，请稍后重试"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !saving && !busy) onClose();
      }}
    >
      <DialogContent
        className={cn(
          "max-h-[85vh] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden duration-200 ease-[var(--ease-maple)] sm:max-w-lg",
          showView && "sm:max-w-xl",
        )}
      >
        {showView && activeAsset ? (
          <>
            <DialogHeader>
              <DialogTitle className="pr-8 text-pretty break-words">
                {activeAsset.title || (
                  <span className="text-muted-foreground">未命名{typeLabel}</span>
                )}
              </DialogTitle>
              <DialogDescription>
                {typeLabel} · {SCOPE_LABEL[activeAsset.scope]}
                {activeAsset.scope === "project" && activeAsset.projectAnchorName
                  ? ` · ${activeAsset.projectAnchorName}`
                  : ""}
                {" · "}更新于 {formatRelative(activeAsset.updatedAt)}
              </DialogDescription>
            </DialogHeader>

            <div key="view" className="asset-panel-in min-h-0 space-y-3 overflow-y-auto">
              <div className="flex flex-wrap items-center gap-2">
                <CategoryBadge category={activeAsset.category} />
                <StatusBadge status={activeAsset.status} />
                <VersionBadge version={activeAsset.currentVersion} />
              </div>

              <AssetViewBody asset={activeAsset} />

              {parseTags(activeAsset.tags).length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {parseTags(activeAsset.tags).map((tag) => (
                    <span
                      key={tag}
                      className="rounded-full bg-muted px-2 py-0.5 text-[0.7rem] text-muted-foreground"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              ) : null}

              <AssetViewMeta asset={activeAsset} />
            </div>

            <DialogFooter>
              {activeAsset.status === "pending" && onDiscard ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="rounded-full text-muted-foreground sm:mr-auto"
                  disabled={busy}
                  onClick={() => onDiscard(activeAsset)}
                >
                  <XIcon aria-hidden />
                  丢弃
                </Button>
              ) : null}
              {activeAsset.status === "pending" ? (
                onConfirm ? (
                  <Button
                    type="button"
                    size="sm"
                    className="rounded-full"
                    disabled={busy}
                    onClick={() => onConfirm(activeAsset)}
                  >
                    {busy ? (
                      <Loader2Icon className="animate-spin" aria-hidden />
                    ) : (
                      <CheckIcon aria-hidden />
                    )}
                    确认
                  </Button>
                ) : null
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="rounded-full"
                  onClick={onClose}
                >
                  关闭
                </Button>
              )}
              <Button
                type="button"
                variant={activeAsset.status === "pending" ? "outline" : "default"}
                size="sm"
                className="rounded-full"
                disabled={busy}
                onClick={beginEdit}
              >
                <PencilIcon aria-hidden />
                编辑
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="pr-8">
                {isCreate ? `新建${typeLabel}` : `编辑${typeLabel}`}
              </DialogTitle>
              <DialogDescription>
                {isCreate
                  ? "正文支持 Markdown；创建即生效，下次 mosaic sync 会拉取。"
                  : "正文支持 Markdown。修改会立即体现在下次 mosaic sync 拉取。"}
              </DialogDescription>
            </DialogHeader>

            <form
              key="edit"
              onSubmit={handleSave}
              className="asset-panel-in min-h-0 space-y-4 overflow-y-auto"
              noValidate
            >
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-title`}>标题</Label>
                <Input
                  id={`${id}-title`}
                  value={form.title}
                  maxLength={MAX_MEMORY_TITLE_LENGTH}
                  placeholder={isMemory ? "一句话概括这条记忆" : `给这个${typeLabel}起个简洁的标题`}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, title: event.target.value }))
                  }
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor={`${id}-content`}>内容</Label>
                <Textarea
                  id={`${id}-content`}
                  value={form.content}
                  rows={8}
                  className="min-h-40 font-mono text-xs leading-relaxed"
                  placeholder={
                    isCreate ? "用 Markdown 编写规则内容" : "用 Markdown 记录具体内容"
                  }
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, content: event.target.value }))
                  }
                  aria-invalid={contentInvalid || contentTooLong}
                />
                <p className="text-xs text-muted-foreground tabular-nums">
                  {form.content.length} / {MAX_ASSET_CONTENT_LENGTH}
                  {contentInvalid ? " · 内容不能为空" : ""}
                  {contentTooLong ? " · 超出上限" : ""}
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                {isMemory ? (
                  <div className="space-y-1.5">
                    <Label htmlFor={`${id}-category`}>类别</Label>
                    <Select
                      value={form.category || undefined}
                      onValueChange={(value) =>
                        setForm((prev) => ({ ...prev, category: value as MemoryCategory }))
                      }
                      disabled={saving}
                    >
                      <SelectTrigger id={`${id}-category`} className="w-full" aria-label="类别">
                        <SelectValue placeholder="选择类别" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="preference">偏好</SelectItem>
                        <SelectItem value="fact">事实</SelectItem>
                        <SelectItem value="lesson">经验</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                ) : null}

                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-scope`}>作用域</Label>
                  <Select
                    value={form.scope}
                    onValueChange={(value) =>
                      setForm((prev) => ({ ...prev, scope: value as AssetScope }))
                    }
                    disabled={saving}
                  >
                    <SelectTrigger id={`${id}-scope`} className="w-full" aria-label="作用域">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="user">用户级：所有项目生效</SelectItem>
                      <SelectItem value="project">项目级：仅当前项目</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor={`${id}-tags`}>标签</Label>
                <Input
                  id={`${id}-tags`}
                  value={form.tags}
                  placeholder="逗号分隔，如 前端, 规范"
                  className="font-mono text-xs"
                  onChange={(event) => setForm((prev) => ({ ...prev, tags: event.target.value }))}
                />
              </div>

              {error ? (
                <p
                  role="alert"
                  className="rounded-[var(--radius-md)] border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs leading-relaxed break-words text-destructive"
                >
                  {error}
                </p>
              ) : null}

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="rounded-full"
                  onClick={cancelEdit}
                  disabled={saving}
                >
                  取消
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  className="rounded-full"
                  disabled={saving || contentInvalid || contentTooLong}
                >
                  {saving ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
                  {saving
                    ? isCreate
                      ? "创建中…"
                      : "保存中…"
                    : isCreate
                      ? `创建${typeLabel}`
                      : "保存修改"}
                </Button>
              </DialogFooter>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** 查看态正文：有原始素材时先列素材、再列提炼结果（绿框标出），否则只展示内容。 */
function AssetViewBody({ asset }: { asset: AssetDto }) {
  const rawInput = asset.rawInput?.trim() ?? "";
  const hasRaw = rawInput.length > 0;

  return (
    <div className="space-y-2.5">
      {hasRaw ? (
        <section className="rounded-[var(--radius-md)] border border-border/60 bg-muted/40 p-3">
          <h4 className="mb-1.5 text-[0.65rem] font-medium tracking-wide text-muted-foreground uppercase">
            原始素材
          </h4>
          <p className="text-xs leading-relaxed whitespace-pre-wrap break-words text-muted-foreground text-pretty">
            {rawInput}
          </p>
        </section>
      ) : null}

      <section
        className={cn(
          "rounded-[var(--radius-md)] border p-3",
          hasRaw
            ? "border-emerald-500/25 bg-emerald-500/6"
            : "border-border/60 bg-muted/30",
        )}
      >
        <h4
          className={cn(
            "mb-1.5 text-[0.65rem] font-medium tracking-wide uppercase",
            hasRaw ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground",
          )}
        >
          {hasRaw ? "提炼结果" : "内容"}
        </h4>
        <p className="text-sm leading-relaxed whitespace-pre-wrap break-words text-foreground/90 text-pretty">
          {asset.content}
        </p>
      </section>
    </div>
  );
}

/** 查看态元信息网格：生成方式 / 作用域 / 来源 / 创建与更新时间。 */
function AssetViewMeta({ asset }: { asset: AssetDto }) {
  const isProject = asset.scope === "project";
  const MethodIcon = asset.generationMethod
    ? GENERATION_METHOD_ICON[asset.generationMethod]
    : null;

  return (
    <dl className="grid gap-x-4 gap-y-1.5 rounded-[var(--radius-md)] border border-border/50 p-3 text-xs sm:grid-cols-2">
      {MethodIcon && asset.generationMethod ? (
        <div className="flex min-w-0 items-center gap-1.5">
          <dt className="shrink-0 text-muted-foreground">生成方式</dt>
          <dd className="inline-flex min-w-0 items-center gap-1 text-foreground/80">
            <MethodIcon className="size-3 shrink-0" aria-hidden />
            {GENERATION_METHOD_LABEL[asset.generationMethod]}
          </dd>
        </div>
      ) : null}
      <div className="flex min-w-0 items-center gap-1.5">
        <dt className="shrink-0 text-muted-foreground">作用域</dt>
        <dd className="inline-flex min-w-0 items-center gap-1 text-foreground/80">
          {isProject ? (
            <FolderGit2Icon className="size-3 shrink-0" aria-hidden />
          ) : (
            <UserIcon className="size-3 shrink-0" aria-hidden />
          )}
          <span className="truncate">
            {SCOPE_LABEL[asset.scope]}
            {isProject && asset.projectAnchorName ? ` · ${asset.projectAnchorName}` : ""}
          </span>
        </dd>
      </div>
      {asset.sourceHarness ? (
        <div className="flex min-w-0 items-center gap-1.5">
          <dt className="shrink-0 text-muted-foreground">来源</dt>
          <dd className="inline-flex min-w-0 items-center gap-1 text-foreground/80">
            <TerminalIcon className="size-3 shrink-0" aria-hidden />
            <span className="truncate">{asset.sourceHarness}</span>
          </dd>
        </div>
      ) : null}
      <div className="flex min-w-0 items-center gap-1.5">
        <dt className="shrink-0 text-muted-foreground">创建于</dt>
        <dd className="truncate text-foreground/80" title={asset.createdAt}>
          {formatRelative(asset.createdAt)}
        </dd>
      </div>
      <div className="flex min-w-0 items-center gap-1.5">
        <dt className="shrink-0 text-muted-foreground">更新于</dt>
        <dd className="truncate text-foreground/80" title={asset.updatedAt}>
          {formatRelative(asset.updatedAt)}
        </dd>
      </div>
    </dl>
  );
}

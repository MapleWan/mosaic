"use client";

import * as React from "react";
import { Loader2Icon } from "lucide-react";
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
import { toErrorMessage } from "@/lib/api/client";
import { createAsset, updateAsset } from "@/lib/api/assets";
import type {
  AssetDto,
  AssetScope,
  AssetType,
  CreateAssetInput,
  MemoryCategory,
  UpdateAssetInput,
} from "@maple/shared";
import { MAX_ASSET_CONTENT_LENGTH, MAX_MEMORY_TITLE_LENGTH } from "@maple/shared";

type AssetEditorProps = {
  /** 待编辑资产；为 null 时弹窗关闭 */
  asset: AssetDto | null;
  /** 新建模式下的资产类型（仅 memory / rule）；非空即打开「新建」弹窗（与 asset 互斥） */
  createType?: Exclude<AssetType, "skill"> | null;
  onClose: () => void;
  /** 保存成功后回调（新建时回传刚创建的资产，便于跳转 / 刷新列表） */
  onSaved: (saved: AssetDto) => void;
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
 * 资产编辑 / 新建弹窗：标题 / 正文（Markdown）/ 类别（记忆专有）/ scope / 标签。
 *
 * 受控于父级：asset 非空为编辑（PATCH /assets/:id），createType 非空为新建
 * （POST /assets，sourceHarness 记为 web）；保存成功后回调 onSaved 让父级
 * 乐观更新 / 跳转，并 router.refresh()。
 *
 * 仅 memory / rule 走弹窗编辑与新建：skill 是目录型资产（SKILL.md + 附属文件），
 * 编辑走 /assets/skills/:id 全页编辑器，新建只支持在列表页导入 zip / 技能文件夹。
 */
export function AssetEditor({ asset, createType = null, onClose, onSaved }: AssetEditorProps) {
  const id = React.useId();
  const [form, setForm] = React.useState<FormState>(() => (asset ? toForm(asset) : EMPTY_FORM));
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // 每次切换到不同资产 / 打开新建弹窗时重置表单，避免残留上一条的内容
  React.useEffect(() => {
    if (asset) {
      setForm(toForm(asset));
      setError(null);
    } else if (createType) {
      setForm(EMPTY_FORM);
      setError(null);
    }
  }, [asset, createType]);

  const open = asset !== null || createType !== null;
  const isCreate = asset === null && createType !== null;
  const effectiveType = asset?.type ?? createType ?? null;
  const typeLabel = effectiveType ? TYPE_LABEL[effectiveType] : "资产";
  const isMemory = effectiveType === "memory";
  const contentInvalid = form.content.trim().length === 0;
  const contentTooLong = form.content.length > MAX_ASSET_CONTENT_LENGTH;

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
      } else if (asset) {
        const input: UpdateAssetInput = {
          title,
          content: form.content,
          scope: form.scope,
          tags,
          ...(category ? { category } : {}),
        };
        const updated = await updateAsset(asset.id, input);
        toast.success("资产已更新");
        onSaved(updated);
      }
      onClose();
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
        if (!nextOpen && !saving) onClose();
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {isCreate ? `新建${typeLabel}` : `编辑${typeLabel}`}
          </DialogTitle>
          <DialogDescription>
            {isCreate
              ? "正文支持 Markdown；创建即生效，下次 mosaic sync 会拉取。"
              : "正文支持 Markdown。修改会立即体现在下次 mosaic sync 拉取。"}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSave} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-title`}>标题</Label>
            <Input
              id={`${id}-title`}
              value={form.title}
              maxLength={MAX_MEMORY_TITLE_LENGTH}
              placeholder={isMemory ? "一句话概括这条记忆" : `给这个${typeLabel}起个简洁的标题`}
              onChange={(event) => setForm((prev) => ({ ...prev, title: event.target.value }))}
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
                isCreate
                  ? "用 Markdown 编写规则内容"
                  : "用 Markdown 记录具体内容"
              }
              onChange={(event) => setForm((prev) => ({ ...prev, content: event.target.value }))}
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
                onValueChange={(value) => setForm((prev) => ({ ...prev, scope: value as AssetScope }))}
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
              className="rounded-[var(--radius-md)] border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs leading-relaxed text-destructive"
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
              onClick={onClose}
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
              {saving ? (isCreate ? "创建中…" : "保存中…") : isCreate ? `创建${typeLabel}` : "保存修改"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

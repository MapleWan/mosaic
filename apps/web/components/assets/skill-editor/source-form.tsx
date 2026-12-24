"use client";

import * as React from "react";
import { Loader2Icon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { updateAssetSource } from "@/lib/api/assets";
import { toErrorMessage } from "@/lib/api/client";
import type { AssetDto, AssetGenerationMethod } from "@maple/shared";

/**
 * 来源追踪表单：记录一个技能从哪来（外部仓库 / AI 生成 / 人工编写 / 派生）。
 *
 * PATCH /assets/:id/source 是独立的 PATCH 语义——每个字段 null 表示清空、
 * 缺省表示不动；本地一律提交 null（清空）或值，不存在「只改部分字段」的场景。
 * URL 字段在前端先做轻校验（服务端 z.string().url() 会 400）。
 */

const METHOD_OPTIONS: { value: AssetGenerationMethod | "none"; label: string }[] = [
  { value: "none", label: "未设置" },
  { value: "ai", label: "AI 生成" },
  { value: "human", label: "人工编写" },
  { value: "imported", label: "外部导入" },
  { value: "derived", label: "派生" },
];

function isValidHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

type SourceFormProps = {
  asset: AssetDto;
  /** 保存成功后把服务端返回的最新资产交回父级（父级据此同步整体状态） */
  onSaved: (asset: AssetDto) => void;
};

export function SourceForm({ asset, onSaved }: SourceFormProps) {
  const [sourceUrl, setSourceUrl] = React.useState(asset.sourceUrl ?? "");
  const [method, setMethod] = React.useState<AssetGenerationMethod | "none">(
    asset.generationMethod ?? "none",
  );
  const [authorName, setAuthorName] = React.useState(asset.authorName ?? "");
  const [authorUrl, setAuthorUrl] = React.useState(asset.authorUrl ?? "");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const dirty =
    sourceUrl !== (asset.sourceUrl ?? "") ||
    method !== (asset.generationMethod ?? "none") ||
    authorName !== (asset.authorName ?? "") ||
    authorUrl !== (asset.authorUrl ?? "");

  async function handleSave() {
    if (saving || !dirty) return;
    const trimmedSourceUrl = sourceUrl.trim();
    const trimmedAuthorUrl = authorUrl.trim();
    if (trimmedSourceUrl && !isValidHttpUrl(trimmedSourceUrl)) {
      setError("来源链接不是合法的 http(s) URL");
      return;
    }
    if (trimmedAuthorUrl && !isValidHttpUrl(trimmedAuthorUrl)) {
      setError("作者主页不是合法的 http(s) URL");
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const updated = await updateAssetSource(asset.id, {
        sourceUrl: trimmedSourceUrl || null,
        generationMethod: method === "none" ? null : method,
        authorName: authorName.trim() || null,
        authorUrl: trimmedAuthorUrl || null,
      });
      onSaved(updated);
      toast.success("来源信息已保存");
    } catch (err) {
      toast.error(toErrorMessage(err, "保存失败，请稍后重试"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      className="space-y-3"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void handleSave();
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="skill-source-url" className="text-xs">
          来源链接
        </Label>
        <Input
          id="skill-source-url"
          value={sourceUrl}
          onChange={(event) => setSourceUrl(event.target.value)}
          placeholder="https://github.com/…"
          inputMode="url"
          maxLength={2000}
          className="text-xs"
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="skill-source-method" className="text-xs">
          生成方式
        </Label>
        <Select
          value={method}
          onValueChange={(value) => setMethod(value as AssetGenerationMethod | "none")}
          disabled={saving}
        >
          <SelectTrigger id="skill-source-method" className="w-full text-xs" aria-label="生成方式">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {METHOD_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="skill-source-author" className="text-xs">
          原作者
        </Label>
        <Input
          id="skill-source-author"
          value={authorName}
          onChange={(event) => setAuthorName(event.target.value)}
          placeholder="原作者显示名"
          maxLength={200}
          className="text-xs"
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="skill-source-author-url" className="text-xs">
          作者主页
        </Label>
        <Input
          id="skill-source-author-url"
          value={authorUrl}
          onChange={(event) => setAuthorUrl(event.target.value)}
          placeholder="https://…"
          inputMode="url"
          maxLength={2000}
          className="text-xs"
        />
      </div>

      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}

      <Button
        type="submit"
        size="sm"
        className="w-full rounded-full"
        disabled={!dirty || saving}
      >
        {saving ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
        {saving ? "保存中…" : "保存来源"}
      </Button>
      <p className="text-[0.65rem] leading-relaxed text-muted-foreground">
        清空字段保存即可清除对应项；这些信息只用于溯源展示，不影响同步。
      </p>
    </form>
  );
}

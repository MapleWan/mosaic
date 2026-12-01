"use client";

import * as React from "react";
import { AlertCircleIcon, Loader2Icon, RotateCcwIcon, SaveIcon } from "lucide-react";
import { toast } from "sonner";

import { MarkdownPreview } from "@/components/settings/markdown-preview";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toErrorMessage } from "@/lib/api/client";
import { updateAboutMd } from "@/lib/api/settings";

const MAX_LENGTH = 200_000;

type AboutFormProps = {
  initialMd: string;
};

/** 关于页 Markdown：编辑与实时预览并排，单独走 PATCH /about。 */
export function AboutForm({ initialMd }: AboutFormProps) {
  const id = React.useId();
  const [value, setValue] = React.useState(initialMd);
  const [baseline, setBaseline] = React.useState(initialMd);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const dirty = value !== baseline;
  const tooLong = value.length > MAX_LENGTH;

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dirty || saving || tooLong) return;

    setSaving(true);
    setError(null);
    try {
      const saved = await updateAboutMd(value);
      setValue(saved.aboutMd);
      setBaseline(saved.aboutMd);
      toast.success("关于页已保存");
    } catch (err) {
      const message = toErrorMessage(err, "保存失败，请稍后重试");
      setError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="glass-panel space-y-4 p-5 sm:p-6"
      aria-labelledby={`${id}-heading`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id={`${id}-heading`} className="font-serif text-lg font-medium tracking-tight">
            关于页内容
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            支持 Markdown 与 GFM（表格、任务列表、代码块），右侧实时预览。
          </p>
        </div>
        {dirty && <Badge variant="secondary">有未保存的更改</Badge>}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-md`}>about.md</Label>
          <Textarea
            id={`${id}-md`}
            value={value}
            rows={16}
            spellCheck={false}
            className="min-h-[320px] font-mono text-[0.8rem] leading-relaxed lg:min-h-[420px]"
            placeholder={"# 你好\n\n写点自我介绍、建站说明或联系方式。"}
            onChange={(event) => setValue(event.target.value)}
            aria-invalid={tooLong}
          />
          <p className="text-right font-mono text-[0.65rem] text-muted-foreground">
            {value.length.toLocaleString("zh-CN")} / {MAX_LENGTH.toLocaleString("zh-CN")}
          </p>
        </div>

        <div className="space-y-1.5">
          <p className="text-sm font-medium">实时预览</p>
          <div className="min-h-[320px] overflow-y-auto rounded-[var(--radius-md)] border border-border/70 bg-card/40 p-4 lg:max-h-[452px] lg:min-h-[420px]">
            <MarkdownPreview
              content={value}
              emptyHint="左侧输入 Markdown，这里会实时渲染；留空则「关于」页显示空状态。"
            />
          </div>
        </div>
      </div>

      {tooLong && (
        <p role="alert" className="text-sm text-destructive">
          内容超出 {MAX_LENGTH.toLocaleString("zh-CN")} 字符上限。
        </p>
      )}

      {error && (
        <p role="alert" className="flex items-start gap-1.5 text-sm leading-relaxed text-destructive">
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-4">
        <p className="text-xs text-muted-foreground">{dirty ? "修改尚未保存" : "已是最新"}</p>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="rounded-full"
            onClick={() => setValue(baseline)}
            disabled={!dirty || saving}
          >
            <RotateCcwIcon aria-hidden />
            重置
          </Button>
          <Button
            type="submit"
            size="sm"
            className="rounded-full"
            disabled={!dirty || saving || tooLong}
          >
            {saving ? <Loader2Icon className="animate-spin" aria-hidden /> : <SaveIcon aria-hidden />}
            {saving ? "保存中…" : "保存关于页"}
          </Button>
        </div>
      </div>
    </form>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { iconPresets, type VectorIcon } from "@maple/shared";
import { SpaceIcon } from "@/components/space-icon";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, toErrorMessage } from "@/lib/api/client";

export function SpaceIconPicker({ value, onChange, disabled }: {
  value: VectorIcon | null;
  onChange: (icon: VectorIcon | null) => void;
  disabled: boolean;
}) {
  const [prompt, setPrompt] = useState("");
  const [preview, setPreview] = useState<VectorIcon | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function generate() {
    if (busy || !prompt.trim()) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    try {
      const icon = await api.post<VectorIcon>("/spaces/generate-icon", { prompt }, { signal: controller.signal });
      setPreview(icon);
    } catch (err) {
      if (!controller.signal.aborted) setError(toErrorMessage(err, "生成失败，请重试"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-3 rounded-xl border border-border/70 p-3">
      <legend className="px-1 text-sm font-medium">空间图标</legend>
      <div className="flex items-center gap-3">
        <SpaceIcon icon={value} className="size-11 shrink-0" />
        <div className="grid grid-cols-6 gap-1">
          {iconPresets.map(({ name, icon }) => (
            <button type="button" key={name} title={name} aria-label={name}
              aria-pressed={value?.length === icon.length && icon.every((p, i) => p.d === value[i].d && p.fill === value[i].fill)}
              className="rounded-lg p-1 hover:bg-accent aria-pressed:ring-2 aria-pressed:ring-primary"
              onClick={() => onChange(icon)}>
              <SpaceIcon icon={icon} className="size-6 max-w-full" />
            </button>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>使用默认对话模型生成 SVG</span>
        <button type="button" disabled={!value} onClick={() => onChange(null)}
          className="shrink-0 underline-offset-4 hover:underline disabled:opacity-50">恢复默认</button>
      </div>
      <div className="flex gap-2">
        <Input value={prompt} onChange={(e) => setPrompt(e.target.value)} disabled={busy}
          aria-label="图标描述" placeholder="例如，蓝底的白色纸飞机" maxLength={400}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void generate();
            }
          }} />
        <Button type="button" variant="outline" disabled={!prompt.trim() || busy} onClick={generate}>
          {busy ? <Loader2 className="animate-spin" /> : <Sparkles />}
          {busy ? "生成中" : preview ? "重新生成" : "AI 生成"}
        </Button>
      </div>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {preview && (
        <div className="flex items-center gap-3 rounded-lg bg-muted/50 p-2" aria-live="polite">
          <SpaceIcon icon={preview} className="size-12" />
          <SpaceIcon icon={preview} className="size-4" />
          <Button className="ml-auto" size="sm" type="button" disabled={busy || preview === value}
            onClick={() => onChange(preview)}>{preview === value ? "已选用" : "选用此图标"}</Button>
        </div>
      )}
    </fieldset>
  );
}

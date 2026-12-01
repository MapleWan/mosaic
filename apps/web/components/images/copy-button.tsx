"use client";

import * as React from "react";
import { CheckIcon, CopyIcon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type CopyButtonProps = {
  value: string;
  label?: string;
  successMessage?: string;
  className?: string;
  variant?: React.ComponentProps<typeof Button>["variant"];
  size?: React.ComponentProps<typeof Button>["size"];
};

/**
 * 复制按钮：优先 Clipboard API；失败（非 https / 权限拒绝）时降级为
 * 一个只读输入框并自动选中，保证低端环境也能手动复制。
 */
export function CopyButton({
  value,
  label = "复制",
  successMessage = "已复制到剪贴板",
  className,
  variant = "outline",
  size = "sm",
}: CopyButtonProps) {
  const inputId = React.useId();
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [copied, setCopied] = React.useState(false);
  const [fallback, setFallback] = React.useState(false);

  async function handleCopy() {
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("clipboard unavailable");
      }
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setFallback(false);
      toast.success(successMessage);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setFallback(true);
      toast.message("无法直接写入剪贴板，已选中文本，请手动复制");
      window.setTimeout(() => {
        const input = inputRef.current;
        if (!input) return;
        input.focus();
        input.select();
      }, 0);
    }
  }

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <Button type="button" variant={variant} size={size} onClick={() => void handleCopy()}>
        {copied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
        {copied ? "已复制" : label}
      </Button>

      {fallback && (
        <div className="flex items-center gap-2">
          <label htmlFor={inputId} className="sr-only">
            待复制的文本
          </label>
          <Input
            id={inputId}
            ref={inputRef}
            readOnly
            value={value}
            onFocus={(event) => event.currentTarget.select()}
            className="h-9 font-mono text-xs"
          />
        </div>
      )}
    </div>
  );
}

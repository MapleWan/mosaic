"use client";

import * as React from "react";
import { CheckIcon, CopyIcon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { copyToClipboard } from "@/lib/clipboard";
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
 * 复制按钮：优先 Clipboard API，非安全上下文（http）自动降级为 execCommand；
 * 两条路都失败时展示一个只读输入框并自动选中，保证任何环境都能手动复制。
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
    const copiedOk = await copyToClipboard(value);
    if (copiedOk) {
      setCopied(true);
      setFallback(false);
      toast.success(successMessage);
      window.setTimeout(() => setCopied(false), 1600);
      return;
    }

    setFallback(true);
    toast.message("无法直接写入剪贴板，已选中文本，请手动复制");
    window.setTimeout(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      input.select();
    }, 0);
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

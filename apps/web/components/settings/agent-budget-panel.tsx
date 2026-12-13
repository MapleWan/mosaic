"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AlertCircleIcon, GaugeIcon, Loader2Icon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toErrorMessage } from "@/lib/api/client";
import { updateAgentBudget } from "@/lib/api/agent-budget";
import type { AgentBudgetSettingsDto, UpdateAgentBudgetInput } from "@maple/shared";

type AgentBudgetPanelProps = {
  initial: AgentBudgetSettingsDto;
};

type FieldKey = "tokenBudget" | "dailyTokenLimit";
type FieldErrors = Partial<Record<FieldKey, string>>;

const FIELD_META: Record<FieldKey, { label: string; hint: string }> = {
  tokenBudget: {
    label: "单次对话预算",
    hint: "一次 run 最多消耗的 token 数（输入 + 输出合计），触顶后智能体会优雅收尾。",
  },
  dailyTokenLimit: {
    label: "每日额度",
    hint: "当天累计可消耗的 token 数，用完后当天不能再发起新的 run，次日自动恢复。",
  },
};

const fmt = (n: number) => n.toLocaleString("zh-CN");
const textOf = (v: number | null) => (v === null ? "" : String(v));

/**
 * 用户级智能体 token 预算设置。
 *
 * 智能体走 BYO Key，token 费用由自己承担，所以允许在站点区间内自定义：
 * 留空 = 跟随站点默认（= 站点上限），只能调紧不能放宽；
 * 修改在下一次 run 开始时生效，不需要重启或重新登录。
 */
export function AgentBudgetPanel({ initial }: AgentBudgetPanelProps) {
  const id = React.useId();
  const router = useRouter();
  const [dto, setDto] = React.useState<AgentBudgetSettingsDto>(initial);
  const [tokenBudget, setTokenBudget] = React.useState(textOf(initial.tokenBudget));
  const [dailyTokenLimit, setDailyTokenLimit] = React.useState(textOf(initial.dailyTokenLimit));
  const [errors, setErrors] = React.useState<FieldErrors>({});
  const [formError, setFormError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  const values: Record<FieldKey, string> = { tokenBudget, dailyTokenLimit };

  /** 输入串 → 提交值：空串 = null（跟随站点默认），非法则返回 undefined */
  function parseField(key: FieldKey, raw: string): number | null | undefined {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (!/^\d+$/.test(trimmed)) {
      setErrors((prev) => ({ ...prev, [key]: "必须是正整数" }));
      return undefined;
    }
    const n = Number(trimmed);
    if (n < dto.floors[key]) {
      setErrors((prev) => ({ ...prev, [key]: `不能低于硬下限 ${fmt(dto.floors[key])}` }));
      return undefined;
    }
    if (n > dto.caps[key]) {
      setErrors((prev) => ({ ...prev, [key]: `不能超过站点上限 ${fmt(dto.caps[key])}` }));
      return undefined;
    }
    return n;
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setErrors({});

    // 只提交真正改动过的字段；任一字段非法就整单不提交
    const input: UpdateAgentBudgetInput = {};
    for (const key of Object.keys(FIELD_META) as FieldKey[]) {
      if (values[key] === textOf(dto[key])) continue;
      const parsed = parseField(key, values[key]);
      if (parsed === undefined) return;
      input[key] = parsed;
    }
    if (input.tokenBudget === undefined && input.dailyTokenLimit === undefined) return;

    setSaving(true);
    try {
      const next = await updateAgentBudget(input);
      setDto(next);
      setTokenBudget(textOf(next.tokenBudget));
      setDailyTokenLimit(textOf(next.dailyTokenLimit));
      setErrors({});
      toast.success("额度已更新", {
        description: "下一次智能体 run 开始时生效。",
      });
      router.refresh();
    } catch (err) {
      const message = toErrorMessage(err, "保存失败，请稍后重试");
      setFormError(message);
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
      noValidate
    >
      <div>
        <h2
          id={`${id}-heading`}
          className="flex items-center gap-2 font-serif text-lg font-medium tracking-tight"
        >
          <GaugeIcon className="size-4 text-muted-foreground" aria-hidden />
          智能体额度
        </h2>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          智能体使用你自己的模型 API Key，token 费用由你承担，因此可以在站点允许的区间内自定义。
          留空表示跟随站点默认；只能调紧，不能放宽。
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {(Object.keys(FIELD_META) as FieldKey[]).map((key) => (
          <div key={key} className="space-y-1.5">
            <Label htmlFor={`${id}-${key}`}>{FIELD_META[key].label}</Label>
            <Input
              id={`${id}-${key}`}
              type="number"
              inputMode="numeric"
              min={dto.floors[key]}
              max={dto.caps[key]}
              step={1}
              value={values[key]}
              onChange={(event) =>
                (key === "tokenBudget" ? setTokenBudget : setDailyTokenLimit)(event.target.value)
              }
              placeholder={`站点默认 ${fmt(dto.caps[key])}`}
              aria-invalid={Boolean(errors[key])}
              aria-describedby={`${id}-${key}-hint`}
            />
            <p
              id={`${id}-${key}-hint`}
              className={errors[key] ? "text-xs text-destructive" : "text-xs text-muted-foreground"}
            >
              {errors[key] ??
                `${FIELD_META[key].hint} 当前生效 ${fmt(dto.effective[key])}，可设区间 ${fmt(dto.floors[key])} ~ ${fmt(dto.caps[key])}。`}
            </p>
          </div>
        ))}
      </div>

      {formError && (
        <p role="alert" className="flex items-start gap-1.5 text-sm leading-relaxed text-destructive">
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
          {formError}
        </p>
      )}

      <div className="flex justify-end border-t border-border/60 pt-4">
        <Button type="submit" size="sm" className="rounded-full" disabled={saving}>
          {saving ? <Loader2Icon className="animate-spin" aria-hidden /> : <GaugeIcon aria-hidden />}
          {saving ? "保存中…" : "保存额度"}
        </Button>
      </div>
    </form>
  );
}

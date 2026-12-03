"use client";

import * as React from "react";
import { AlertCircleIcon, Loader2Icon, PlusIcon, RotateCcwIcon, SaveIcon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";

import { AvatarPicker } from "@/components/settings/avatar-picker";
import {
  SOCIAL_ICON_OPTIONS,
  SocialLinkGlyph,
} from "@/components/social/social-icons";
import { Badge } from "@/components/ui/badge";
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
import { Textarea } from "@/components/ui/textarea";
import { toErrorMessage } from "@/lib/api/client";
import { updateSiteProfile } from "@/lib/api/settings";
import {
  checkSocialLinkUrl,
  type SocialLinkIcon,
  type SocialLinkUrlIssue,
  type SiteSettingsDto,
} from "@maple/shared";

type SocialRow = { key: string; url: string; icon: SocialLinkIcon };

type FormState = {
  siteTitle: string;
  siteDescription: string;
  avatarImageId: string | null;
  socials: SocialRow[];
};

let socialSeq = 0;
function rowKey(): string {
  socialSeq += 1;
  return `social-${socialSeq}`;
}

function toForm(settings: SiteSettingsDto): FormState {
  return {
    siteTitle: settings.siteTitle ?? "",
    siteDescription: settings.siteDescription ?? "",
    avatarImageId: settings.avatarImageId ?? null,
    socials: (settings.socialLinks ?? []).map((link) => ({
      key: rowKey(),
      url: link.url,
      icon: link.icon ?? "auto",
    })),
  };
}

function comparable(form: FormState): string {
  return JSON.stringify({
    siteTitle: form.siteTitle.trim(),
    siteDescription: form.siteDescription.trim(),
    avatarImageId: form.avatarImageId ?? null,
    socials: form.socials
      .filter((row) => row.url.trim())
      .map((row) => ({ url: row.url.trim(), icon: row.icon })),
  });
}

/** 各校验失败原因对应的文案 */
const SOCIAL_URL_ERRORS: Record<SocialLinkUrlIssue, string> = {
  empty: "请填写链接",
  too_long: "链接最多 500 个字符",
  invalid: "链接格式无法识别，试试 https://… 或 mailto:…",
  protocol: "仅支持 http/https/mailto/tel 链接",
};

type SiteProfileFormProps = {
  initial: SiteSettingsDto;
};

/** 站点信息表单：站名 / 描述 / 社交链接 / 头像，脏状态与保存失败都显式提示。 */
export function SiteProfileForm({ initial }: SiteProfileFormProps) {
  const id = React.useId();
  const [form, setForm] = React.useState<FormState>(() => toForm(initial));
  const [baseline, setBaseline] = React.useState<FormState>(() => toForm(initial));
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const dirty = comparable(form) !== comparable(baseline);

  const titleError = form.siteTitle.trim() ? null : "站名不能为空";
  const titleTooLong = form.siteTitle.length > 100 ? "站名最多 100 个字符" : null;
  const descriptionTooLong =
    form.siteDescription.length > 300 ? "描述最多 300 个字符" : null;

  const socialErrors = form.socials.map((row) => {
    const url = row.url.trim();
    if (!url) return null;
    const checked = checkSocialLinkUrl(url);
    if (!checked.ok) return SOCIAL_URL_ERRORS[checked.issue];
    return null;
  });

  const hasSocialError = socialErrors.some(Boolean);
  const hasError = Boolean(titleError || titleTooLong || descriptionTooLong || hasSocialError);
  const canSave = dirty && !hasError && !saving;

  function patch(next: Partial<FormState>) {
    setForm((prev) => ({ ...prev, ...next }));
  }

  function addSocial() {
    if (form.socials.length >= 20) {
      toast.message("最多 20 条社交链接");
      return;
    }
    patch({ socials: [...form.socials, { key: rowKey(), url: "", icon: "auto" }] });
  }

  function updateSocial(key: string, next: Partial<Pick<SocialRow, "url" | "icon">>) {
    patch({
      socials: form.socials.map((row) => (row.key === key ? { ...row, ...next } : row)),
    });
  }

  function removeSocial(key: string) {
    patch({ socials: form.socials.filter((row) => row.key !== key) });
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave) return;

    setSaving(true);
    setError(null);

    try {
      const saved = await updateSiteProfile({
        siteTitle: form.siteTitle.trim(),
        siteDescription: form.siteDescription.trim(),
        avatarImageId: form.avatarImageId,
        socialLinks: form.socials
          .filter((row) => row.url.trim())
          .map((row) => {
            const checked = checkSocialLinkUrl(row.url.trim());
            // 归一化后入库：裸域名补 https://，裸邮箱补 mailto:
            return {
              url: checked.ok ? checked.url : row.url.trim(),
              // 选了「自动识别」就不落库，手动指定才写死图标
              ...(row.icon === "auto" ? {} : { icon: row.icon }),
            };
          }),
      });
      const next = toForm(saved);
      setForm(next);
      setBaseline(next);
      toast.success("站点信息已保存");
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
      className="glass-panel space-y-6 p-5 sm:p-6"
      aria-labelledby={`${id}-heading`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id={`${id}-heading`} className="font-serif text-lg font-medium tracking-tight">
            站点信息
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            站名与描述会出现在导航、首页标题与分享卡片里。
          </p>
        </div>
        {dirty && <Badge variant="secondary">有未保存的更改</Badge>}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-title`}>站名</Label>
          <Input
            id={`${id}-title`}
            value={form.siteTitle}
            maxLength={100}
            onChange={(event) => patch({ siteTitle: event.target.value })}
            aria-invalid={Boolean(titleError || titleTooLong)}
            aria-describedby={`${id}-title-hint`}
          />
          <p
            id={`${id}-title-hint`}
            className="text-xs text-muted-foreground"
            aria-live="polite"
          >
            {titleError ?? titleTooLong ?? `${form.siteTitle.length}/100`}
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${id}-description`}>站点描述</Label>
          <Textarea
            id={`${id}-description`}
            value={form.siteDescription}
            rows={2}
            maxLength={300}
            className="min-h-16"
            onChange={(event) => patch({ siteDescription: event.target.value })}
            aria-invalid={Boolean(descriptionTooLong)}
            placeholder="一句话介绍这个站点"
          />
          <p className="text-xs text-muted-foreground">
            {descriptionTooLong ?? `${form.siteDescription.length}/300`}
          </p>
        </div>
      </div>

      <div className="space-y-2 border-t border-border/60 pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-sm font-medium">头像</p>
            <p className="text-xs text-muted-foreground">从图片库选择，或先清除等有合适的再说。</p>
          </div>
        </div>
        <AvatarPicker
          value={form.avatarImageId}
          onChange={(imageId) => patch({ avatarImageId: imageId })}
          siteName={form.siteTitle}
        />
      </div>

      <div className="space-y-3 border-t border-border/60 pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-sm font-medium">社交链接</p>
            <p className="text-xs text-muted-foreground">
              可留空；显示在「关于」页，直接写完整地址。支持 https:// 与 mailto: 链接，
              只填域名或邮箱也会自动补全协议；图标默认按地址识别，也可手动指定。
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="rounded-full"
            onClick={addSocial}
            disabled={form.socials.length >= 20}
          >
            <PlusIcon aria-hidden />
            添加链接
          </Button>
        </div>

        {form.socials.length === 0 ? (
          <p className="rounded-[var(--radius-md)] border border-dashed border-border/80 px-3 py-4 text-center text-xs text-muted-foreground">
            还没有社交链接。可以添加 GitHub、X、RSS 等入口。
          </p>
        ) : (
          <ul className="space-y-3">
            {form.socials.map((row, index) => {
              const rowError = socialErrors[index];
              const fieldId = `${id}-social-${row.key}`;
              return (
                <li
                  key={row.key}
                  className="rounded-[var(--radius-md)] border border-border/70 bg-card/40 p-3"
                >
                  <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_9.5rem_auto] sm:items-start">
                    <div className="space-y-1">
                      <Label htmlFor={`${fieldId}-url`} className="text-xs">
                        地址
                      </Label>
                      <Input
                        id={`${fieldId}-url`}
                        value={row.url}
                        maxLength={500}
                        inputMode="url"
                        placeholder="github.com/you 或 you@example.com"
                        onChange={(event) => updateSocial(row.key, { url: event.target.value })}
                        aria-invalid={Boolean(rowError)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor={`${fieldId}-icon`} className="text-xs">
                        图标
                      </Label>
                      <Select
                        value={row.icon}
                        onValueChange={(value) =>
                          updateSocial(row.key, { icon: value as SocialLinkIcon })
                        }
                      >
                        <SelectTrigger
                          id={`${fieldId}-icon`}
                          size="sm"
                          className="w-full"
                          aria-label="选择图标"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {SOCIAL_ICON_OPTIONS.map((option) => (
                            <SelectItem key={option.value} value={option.value}>
                              <SocialLinkGlyph kind={option.value} />
                              {option.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="sm:mt-5"
                      onClick={() => removeSocial(row.key)}
                      title="删除这条链接"
                    >
                      <Trash2Icon aria-hidden />
                      <span className="sr-only">删除第 {index + 1} 条社交链接</span>
                    </Button>
                  </div>
                  {rowError && (
                    <p className="mt-1.5 flex items-center gap-1 text-xs text-destructive">
                      <AlertCircleIcon className="size-3.5" aria-hidden />
                      {rowError}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {error && (
        <p role="alert" className="flex items-start gap-1.5 text-sm leading-relaxed text-destructive">
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-4">
        <p className="text-xs text-muted-foreground">
          {dirty ? "修改尚未保存" : "已是最新"}
        </p>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="rounded-full"
            onClick={() => setForm(baseline)}
            disabled={!dirty || saving}
          >
            <RotateCcwIcon aria-hidden />
            重置
          </Button>
          <Button type="submit" size="sm" className="rounded-full" disabled={!canSave}>
            {saving ? <Loader2Icon className="animate-spin" aria-hidden /> : <SaveIcon aria-hidden />}
            {saving ? "保存中…" : "保存站点信息"}
          </Button>
        </div>
      </div>
    </form>
  );
}

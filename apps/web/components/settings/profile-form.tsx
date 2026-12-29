"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircleIcon,
  GlobeIcon,
  LayoutGridIcon,
  Loader2Icon,
  NotebookPenIcon,
  PlusIcon,
  RotateCcwIcon,
  SaveIcon,
  Trash2Icon,
} from "lucide-react";
import { toast } from "sonner";

import { AvatarPicker } from "@/components/settings/avatar-picker";
import { SOCIAL_ICON_OPTIONS, SocialLinkGlyph } from "@/components/social/social-icons";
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
import { updateProfile } from "@/lib/api/profile";
import { cn } from "@/lib/utils";
import {
  checkSocialLinkUrl,
  type HomeView,
  type ProfileDto,
  type SocialLinkIcon,
  type SocialLinkUrlIssue,
  type SpaceDto,
} from "@maple/shared";

type SocialRow = { key: string; url: string; icon: SocialLinkIcon };

type FormState = {
  displayName: string;
  bio: string;
  aboutMd: string;
  avatarImageId: string | null;
  socials: SocialRow[];
  defaultSpaceId: string | null;
  homeView: HomeView;
  journalAutoOpen: boolean;
};

/** 首页默认打开的页面：与后端 HomeView 枚举一一对应 */
const HOME_VIEW_OPTIONS: {
  value: HomeView;
  label: string;
  icon: typeof GlobeIcon;
}[] = [
  { value: "site", label: "网站主页", icon: GlobeIcon },
  { value: "space", label: "我的默认空间", icon: LayoutGridIcon },
  { value: "journal", label: "每日记录", icon: NotebookPenIcon },
];

let socialSeq = 0;
function rowKey(): string {
  socialSeq += 1;
  return `social-${socialSeq}`;
}

function toForm(profile: ProfileDto): FormState {
  return {
    displayName: profile.displayName ?? "",
    bio: profile.bio ?? "",
    aboutMd: profile.aboutMd ?? "",
    avatarImageId: profile.avatarImageId ?? null,
    socials: (profile.socialLinks ?? []).map((link) => ({
      key: rowKey(),
      url: link.url,
      icon: link.icon ?? "auto",
    })),
    defaultSpaceId: profile.defaultSpace?.id ?? null,
    homeView: profile.homeView ?? "site",
    journalAutoOpen: profile.journalAutoOpen ?? true,
  };
}

function comparable(form: FormState): string {
  return JSON.stringify({
    displayName: form.displayName.trim(),
    bio: form.bio.trim(),
    aboutMd: form.aboutMd,
    avatarImageId: form.avatarImageId ?? null,
    defaultSpaceId: form.defaultSpaceId ?? null,
    homeView: form.homeView,
    journalAutoOpen: form.journalAutoOpen,
    socials: form.socials
      .filter((row) => row.url.trim())
      .map((row) => ({ url: row.url.trim(), icon: row.icon })),
  });
}

const SOCIAL_URL_ERRORS: Record<SocialLinkUrlIssue, string> = {
  empty: "请填写链接",
  too_long: "链接最多 500 个字符",
  invalid: "链接格式无法识别，试试 https://… 或 mailto:…",
  protocol: "仅支持 http/https/mailto/tel 链接",
};

type ProfileFormProps = {
  profile: ProfileDto;
  /** 自己拥有的空间：用于挑选默认空间 */
  spaces: SpaceDto[];
};

/**
 * 个人资料表单：显示名 / 简介 / 关于页 Markdown / 头像 / 社交链接。
 * 用户名是登录凭据不可在此修改；站点级设置已移入管理后台。
 */
export function ProfileForm({ profile, spaces }: ProfileFormProps) {
  const router = useRouter();
  const id = React.useId();
  const [form, setForm] = React.useState<FormState>(() => toForm(profile));
  const [baseline, setBaseline] = React.useState<FormState>(() => toForm(profile));
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const dirty = comparable(form) !== comparable(baseline);

  const displayNameTooLong = form.displayName.length > 80 ? "显示名最多 80 个字符" : null;
  const bioTooLong = form.bio.length > 300 ? "简介最多 300 个字符" : null;

  const socialErrors = form.socials.map((row) => {
    const url = row.url.trim();
    if (!url) return null;
    const checked = checkSocialLinkUrl(url);
    // 非 URL 的联系方式（QQ 号 / 微信号等）允许原样保存；仅拦截危险协议与超长
    if (!checked.ok) {
      if (checked.issue === "protocol") return SOCIAL_URL_ERRORS.protocol;
      if (checked.issue === "too_long") return SOCIAL_URL_ERRORS.too_long;
    }
    return null;
  });

  const hasSocialError = socialErrors.some(Boolean);
  const hasError = Boolean(displayNameTooLong || bioTooLong || hasSocialError);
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

  /** 首页选项的补充说明：跟随当前默认空间变化 */
  function homeViewHint(value: HomeView): string {
    if (value === "site") return "社区里所有人的公开文章";
    if (value === "journal") return "今天的工作日志与待办";
    const target = spaces.find((space) => space.id === form.defaultSpaceId);
    return target ? `打开「${target.name}」` : "打开你排序最前的空间";
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave) return;

    setSaving(true);
    setError(null);

    try {
      const saved = await updateProfile({
        displayName: form.displayName.trim(),
        bio: form.bio.trim(),
        aboutMd: form.aboutMd,
        avatarImageId: form.avatarImageId,
        defaultSpaceId: form.defaultSpaceId,
        homeView: form.homeView,
        journalAutoOpen: form.journalAutoOpen,
        socialLinks: form.socials
          .filter((row) => row.url.trim())
          .map((row) => ({
            // 原样提交用户填写的内容，不再自动补协议头（避免把 QQ 号拼成 https://QQ号）
            url: row.url.trim(),
            ...(row.icon === "auto" ? {} : { icon: row.icon }),
          })),
      });
      const next = toForm(saved);
      setForm(next);
      setBaseline(next);
      toast.success("个人资料已保存");
      router.refresh();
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
            个人资料
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            显示名与简介会出现在你的公开主页、文章卡片与评论式署名里；用户名
            <span className="mx-1 font-mono text-foreground/80">@{profile.username}</span>
            是登录凭据，不可在此修改。
          </p>
        </div>
        {dirty && <Badge variant="secondary">有未保存的更改</Badge>}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-displayName`}>显示名</Label>
          <Input
            id={`${id}-displayName`}
            value={form.displayName}
            maxLength={80}
            onChange={(event) => patch({ displayName: event.target.value })}
            aria-invalid={Boolean(displayNameTooLong)}
            aria-describedby={`${id}-displayName-hint`}
            placeholder="想让别人怎么称呼你"
          />
          <p id={`${id}-displayName-hint`} className="text-xs text-muted-foreground" aria-live="polite">
            {displayNameTooLong ?? `${form.displayName.length}/80，留空则显示用户名`}
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${id}-bio`}>一句话简介</Label>
          <Textarea
            id={`${id}-bio`}
            value={form.bio}
            rows={2}
            maxLength={300}
            className="min-h-16"
            onChange={(event) => patch({ bio: event.target.value })}
            aria-invalid={Boolean(bioTooLong)}
            placeholder="介绍一下你自己"
          />
          <p className="text-xs text-muted-foreground">
            {bioTooLong ?? `${form.bio.length}/300`}
          </p>
        </div>
      </div>

      <div className="grid gap-4 border-t border-border/60 pt-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-defaultSpace`}>默认空间</Label>
          <Select
            value={form.defaultSpaceId ?? "none"}
            onValueChange={(value) => patch({ defaultSpaceId: value === "none" ? null : value })}
          >
            <SelectTrigger id={`${id}-defaultSpace`} className="w-full">
              <SelectValue placeholder="不设置" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">不设置</SelectItem>
              {spaces.map((space) => (
                <SelectItem key={space.id} value={space.id}>
                  {space.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            {spaces.length === 0
              ? "你还没有空间，可先在「设置 / 空间管理」里创建。"
              : "首页选择「我的默认空间」时，打开的就是它。"}
          </p>
        </div>

        <div className="space-y-1.5">
          <p className="text-sm font-medium">首页默认打开的页面</p>
          <p className="text-xs text-muted-foreground">登录后访问站点根路径时，默认进入这里。</p>
          <div
            role="radiogroup"
            aria-label="首页默认打开的页面"
            className="mt-1.5 grid gap-1.5"
          >
            {HOME_VIEW_OPTIONS.map((option) => {
              const Icon = option.icon;
              const active = form.homeView === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => patch({ homeView: option.value })}
                  className={cn(
                    "flex items-center gap-2.5 rounded-[var(--radius-md)] border px-3 py-2 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                    active
                      ? "border-primary/50 bg-primary/10"
                      : "border-border/70 hover:bg-accent/40",
                  )}
                >
                  <Icon
                    className={cn("size-4 shrink-0 text-muted-foreground", active && "text-primary")}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{option.label}</span>
                    <span className="block text-xs text-muted-foreground">
                      {homeViewHint(option.value)}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
          <label className="flex cursor-pointer items-start gap-2.5 pt-3 text-sm">
            <input
              type="checkbox"
              className="mt-1 size-4 accent-primary"
              checked={form.journalAutoOpen}
              onChange={(event) => patch({ journalAutoOpen: event.target.checked })}
            />
            <span>
              每天首次进入时自动打开每日记录
              <span className="block text-xs text-muted-foreground">
                同一账号每天只自动打开一次。关闭后，仍可从导航栏进入每日记录。
              </span>
            </span>
          </label>
          {form.homeView === "space" && !form.defaultSpaceId && (
            <p className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-300">
              <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              还没设置默认空间，打开首页时会进入你排序最前的那个空间。
            </p>
          )}
        </div>
      </div>

      <div className="space-y-2 border-t border-border/60 pt-4">
        <p className="text-sm font-medium">头像</p>
        <p className="text-xs text-muted-foreground">从你的图片库选择，或先清除等有合适的再说。</p>
        <AvatarPicker
          value={form.avatarImageId}
          onChange={(imageId) => patch({ avatarImageId: imageId })}
          siteName={form.displayName || profile.username}
        />
      </div>

      <div className="space-y-2 border-t border-border/60 pt-4">
        <Label htmlFor={`${id}-aboutMd`}>关于我（Markdown）</Label>
        <p className="text-xs text-muted-foreground">
          会显示在你的公开个人主页，可以写更详细的自我介绍、经历或联系方式。
        </p>
        <Textarea
          id={`${id}-aboutMd`}
          value={form.aboutMd}
          rows={8}
          className="min-h-40 font-mono text-sm"
          onChange={(event) => patch({ aboutMd: event.target.value })}
          placeholder="支持 Markdown 语法……"
        />
      </div>

      <div className="space-y-3 border-t border-border/60 pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-sm font-medium">社交链接</p>
            <p className="text-xs text-muted-foreground">
              可留空；显示在你的公开主页。支持 https:// 与 mailto: 链接，只填域名或邮箱也会自动补全协议；
              图标默认按地址识别，也可手动指定。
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
        <p className="text-xs text-muted-foreground">{dirty ? "修改尚未保存" : "已是最新"}</p>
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
            {saving ? "保存中…" : "保存资料"}
          </Button>
        </div>
      </div>
    </form>
  );
}

"use client";

import { SpaceIcon } from "@/components/space-icon";
import * as React from "react";
import { useRouter } from "next/navigation";
import {
  CornerDownLeftIcon,
  FileTextIcon,
  HashIcon,
  InfoIcon,
  SearchIcon,
  SettingsIcon,
  SparklesIcon,
  UserRoundIcon,
} from "lucide-react";

import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";
import { cn } from "@/lib/utils";
import type { SpaceDto, Viewer } from "@maple/shared";

export const OPEN_SEARCH_EVENT = "maple:open-search";

type SearchCommandProps = {
  spaces: SpaceDto[];
  viewer: Viewer;
  className?: string;
};

/**
 * 全局搜索入口：⌘K / Ctrl+K 打开命令面板。
 * 输入回车直接跳 `/search?q=`；输入为空时回车走「快速前往」条目。
 */
export function SearchCommand({ spaces, viewer, className }: SearchCommandProps) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [isMac, setIsMac] = React.useState(false);

  React.useEffect(() => {
    setIsMac(/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent));
  }, []);

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // 某些库合成派发的 keydown 没有 key，直接读会抛错
      if (!event.key) return;
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        setOpen((value) => !value);
      }
    };
    const onOpenEvent = () => setOpen(true);

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener(OPEN_SEARCH_EVENT, onOpenEvent);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(OPEN_SEARCH_EVENT, onOpenEvent);
    };
  }, []);

  const run = React.useCallback((action: () => void) => {
    setOpen(false);
    setQuery("");
    action();
  }, []);

  const submitSearch = React.useCallback(() => {
    const keyword = query.trim();
    if (!keyword) return;
    run(() => router.push(`/search?q=${encodeURIComponent(keyword)}`));
  }, [query, router, run]);

  return (
    <>
      {/* 桌面端：搜索胶囊（lg 起才放得下，md~lg 区间用下方图标钮，否则 header 溢出） */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="搜索文章（快捷键 Command 或 Control 加 K）"
        aria-keyshortcuts="Meta+K Control+K"
        className={cn(
          "hidden h-9 w-full max-w-64 items-center gap-2 rounded-full border border-border/70 bg-card/60 px-3.5 text-sm text-muted-foreground lg:flex",
          "transition-colors duration-200 hover:border-primary/35 hover:bg-card hover:text-foreground",
          "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none",
          className,
        )}
      >
        <SearchIcon className="size-4 shrink-0" aria-hidden />
        <span className="truncate">搜索文章…</span>
        <kbd className="ml-auto hidden items-center gap-0.5 rounded border border-border/70 bg-muted/60 px-1.5 py-0.5 font-mono text-[0.65rem] tracking-tight lg:inline-flex">
          {isMac ? "⌘" : "Ctrl"} K
        </kbd>
      </button>

      {/* 移动端：图标按钮 */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="搜索"
        className="grid size-9 place-items-center rounded-full border border-border/70 bg-card/60 text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none lg:hidden"
      >
        <SearchIcon className="size-4" aria-hidden />
      </button>

      <CommandDialog
        open={open}
        onOpenChange={setOpen}
        title="站内搜索"
        description="搜索文章、标签或跳转到空间"
        className="glass-panel top-[18vh] max-w-[min(36rem,calc(100%-2rem))] gap-0 border-0 bg-popover/70 p-0 shadow-2xl backdrop-blur-2xl"
      >
        <Command className="bg-transparent" loop>
          <CommandInput
            value={query}
            onValueChange={setQuery}
            placeholder="搜索文章、标签，或输入空间名…"
            onKeyDown={(event) => {
              if (event.key === "Enter" && query.trim()) {
                event.preventDefault();
                event.stopPropagation();
                submitSearch();
              }
            }}
          />
          <CommandList className="max-h-[min(26rem,60vh)]">
            <CommandEmpty>没有匹配的内容，换个关键词试试。</CommandEmpty>

            <CommandGroup heading="快速前往">
              <CommandItem
                value={`搜索文章 ${query}`}
                onSelect={submitSearch}
                disabled={!query.trim()}
              >
                <SearchIcon aria-hidden />
                搜索「{query.trim() || "关键词"}」
                <CommandShortcut>↵</CommandShortcut>
              </CommandItem>
              <CommandItem value="关于站点 站点介绍 about" onSelect={() => run(() => router.push("/about"))}>
                <InfoIcon aria-hidden />
                关于站点
              </CommandItem>
              {viewer.authenticated && viewer.user && (
                <CommandItem
                  value="关于我 个人主页 我的主页 about me"
                  onSelect={() => run(() => router.push(`/u/${viewer.user?.username}`))}
                >
                  <UserRoundIcon aria-hidden />
                  关于我（个人主页）
                </CommandItem>
              )}
              <CommandItem value="设置 站点设置 settings" onSelect={() => run(() => router.push("/settings"))}>
                <SettingsIcon aria-hidden />
                设置
              </CommandItem>
            </CommandGroup>

            {spaces.length > 0 && (
              <>
                <CommandSeparator />
                <CommandGroup heading="空间">
                  {spaces.map((space) => (
                    <CommandItem
                      key={space.id}
                      value={`${space.name} ${space.slug} ${space.description}`}
                      onSelect={() => run(() => router.push(`/${space.slug}`))}
                    >
                      {space.icon ? <SpaceIcon icon={space.icon} /> : space.visibility === "private" ? (
                        <HashIcon aria-hidden />
                      ) : (
                        <FileTextIcon aria-hidden />
                      )}
                      <span className="truncate">{space.name}</span>
                      {space.visibility === "private" && (
                        <span className="ml-auto rounded-full border border-border/70 px-1.5 py-0.5 text-[0.65rem] text-muted-foreground">
                          私密
                        </span>
                      )}
                    </CommandItem>
                  ))}
                </CommandGroup>
              </>
            )}

            <CommandSeparator />
            <CommandGroup heading="提示">
              <CommandItem value="快捷键 提示" disabled className="opacity-100">
                <SparklesIcon aria-hidden />
                <span className="text-xs text-muted-foreground">
                  输入关键词后回车直接搜索；↑↓ 选择，Esc 关闭
                </span>
                <CommandShortcut className="flex items-center gap-1">
                  <CornerDownLeftIcon className="size-3" aria-hidden />
                </CommandShortcut>
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </CommandDialog>
    </>
  );
}

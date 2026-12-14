"use client";

import { ChevronDownIcon, MonitorIcon, MoonIcon, SunIcon } from "lucide-react";

import { useTheme } from "@/components/theme/theme-provider";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { MODES, PALETTE_OPTIONS, type Mode } from "@/lib/theme";

const MODE_OPTIONS: { value: Mode; label: string; Icon: typeof SunIcon }[] = [
  { value: "light", label: "亮色", Icon: SunIcon },
  { value: "dark", label: "暗色", Icon: MoonIcon },
  { value: "system", label: "跟随系统", Icon: MonitorIcon },
];

export function ThemeControls({ className }: { className?: string }) {
  const { palette, mode, resolvedMode, setPalette, setMode } = useTheme();
  const activePalette = PALETTE_OPTIONS.find((option) => option.value === palette);

  return (
    <div className={cn("flex items-center gap-2", className)}>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`选择主题配色（当前：${activePalette?.label ?? ""}）`}
          title={`选择主题配色（当前：${activePalette?.label ?? ""}）`}
          className={cn(
            "flex h-8 items-center gap-1 rounded-full border border-border/70 bg-card/60 px-2 outline-none",
            "transition-colors duration-200 hover:bg-accent hover:text-accent-foreground",
            "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
            "data-[state=open]:bg-accent data-[state=open]:text-accent-foreground",
          )}
        >
          <span
            aria-hidden
            className="size-4 rounded-full shadow-[inset_0_1px_0_rgb(255_255_255/0.45),inset_0_-1px_2px_rgb(0_0_0/0.18)]"
            style={{
              backgroundImage: activePalette?.swatch,
            }}
          />
          <span className="sr-only">{activePalette?.label}</span>
          <ChevronDownIcon
            aria-hidden
            className="size-3.5 text-muted-foreground transition-transform duration-200 data-[state=open]:rotate-180"
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuRadioGroup
            value={palette}
            onValueChange={(value) => setPalette(value as typeof palette)}
          >
            {PALETTE_OPTIONS.map((option) => (
              <DropdownMenuRadioItem
                key={option.value}
                value={option.value}
                className="items-center gap-2.5 py-1.5"
              >
                <span
                  aria-hidden
                  className="size-5 shrink-0 rounded-full shadow-[inset_0_1px_0_rgb(255_255_255/0.45),inset_0_-1px_2px_rgb(0_0_0/0.18)]"
                  style={{ backgroundImage: option.swatch }}
                />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-sm">{option.label}</span>
                  <span className="line-clamp-2 text-xs leading-snug text-muted-foreground group-focus/dropdown-menu-item:text-accent-foreground/80">
                    {option.hint.split("：")[1]}
                  </span>
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      <div
        role="group"
        aria-label="明暗模式"
        className="flex items-center gap-0.5 rounded-full border border-border/70 bg-card/60 p-1"
      >
        {MODES.map((value) => {
          const option = MODE_OPTIONS.find((item) => item.value === value)!;
          const { Icon } = option;
          const active = mode === value;
          const isResolved = value === "system" ? resolvedMode : value;
          return (
            <button
              key={value}
              type="button"
              onClick={() => setMode(value)}
              aria-label={option.label}
              aria-pressed={active}
              title={
                value === "system" ? `跟随系统（当前${isResolved === "dark" ? "暗色" : "亮色"}）` : option.label
              }
              className={cn(
                "grid size-6 place-items-center rounded-full outline-none",
                "text-muted-foreground transition-colors duration-200",
                "hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                active && "bg-accent text-accent-foreground hover:text-accent-foreground",
              )}
            >
              <Icon className="size-3.5" aria-hidden />
              <span className="sr-only">{option.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * 账户下拉菜单内的主题区：色板与明暗模式内联展开，
 * 点选后不关闭菜单，可实时预览效果。
 */
export function ThemeMenuSection() {
  const { palette, mode, resolvedMode, setPalette, setMode } = useTheme();

  return (
    <div className="flex flex-col gap-2.5 px-2 py-1.5">
      <div className="flex flex-col gap-1.5">
        <p className="text-[0.65rem] font-medium uppercase tracking-[0.16em] text-muted-foreground">
          主题配色
        </p>
        <div role="group" aria-label="主题配色" className="grid grid-cols-3 gap-1">
          {PALETTE_OPTIONS.map((option) => {
            const active = option.value === palette;
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => setPalette(option.value)}
                aria-pressed={active}
                aria-label={option.label}
                title={option.hint}
                className={cn(
                  "flex items-center justify-center gap-1.5 rounded-full border px-1 py-1 text-[0.65rem] outline-none",
                  "transition-colors duration-200",
                  "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                  active
                    ? "border-primary/40 bg-accent font-medium text-accent-foreground"
                    : "border-border/70 text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                )}
              >
                <span
                  aria-hidden
                  className="size-3 shrink-0 rounded-full shadow-[inset_0_1px_0_rgb(255_255_255/0.45),inset_0_-1px_2px_rgb(0_0_0/0.18)]"
                  style={{ backgroundImage: option.swatch }}
                />
                <span className="truncate">{option.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <p className="text-[0.65rem] font-medium uppercase tracking-[0.16em] text-muted-foreground">
          明暗模式
        </p>
        <div
          role="group"
          aria-label="明暗模式"
          className="grid grid-cols-3 gap-0.5 rounded-full border border-border/70 bg-card/60 p-0.5"
        >
          {MODES.map((value) => {
            const option = MODE_OPTIONS.find((item) => item.value === value)!;
            const { Icon } = option;
            const active = mode === value;
            const isResolved = value === "system" ? resolvedMode : value;
            return (
              <button
                key={value}
                type="button"
                onClick={() => setMode(value)}
                aria-pressed={active}
                aria-label={option.label}
                title={
                  value === "system"
                    ? `跟随系统（当前${isResolved === "dark" ? "暗色" : "亮色"}）`
                    : option.label
                }
                className={cn(
                  "flex items-center justify-center gap-1 rounded-full px-1 py-1 text-[0.65rem] outline-none",
                  "transition-colors duration-200",
                  "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                  active
                    ? "bg-accent font-medium text-accent-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="size-3 shrink-0" aria-hidden />
                <span className="truncate">{option.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

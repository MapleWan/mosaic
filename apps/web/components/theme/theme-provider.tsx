"use client";

import * as React from "react";

import {
  DEFAULT_MODE,
  DEFAULT_PALETTE,
  MODE_COOKIE,
  PALETTE_COOKIE,
  applyTheme,
  isMode,
  isPalette,
  readCookie,
  systemMode,
  writeCookie,
  type Mode,
  type Palette,
  type ResolvedMode,
} from "@/lib/theme";

type ThemeContextValue = {
  palette: Palette;
  mode: Mode;
  resolvedMode: ResolvedMode;
  setPalette: (palette: Palette) => void;
  setMode: (mode: Mode) => void;
};

const ThemeContext = React.createContext<ThemeContextValue | null>(null);

/**
 * DOM 是主题的唯一事实来源（首帧脚本已经写过一次），
 * 这里用 MutationObserver 订阅 `<html>` 的 data-theme / class，
 * 因此任何地方直接改 DOM 也能让 React 同步。
 */
const STORE_SEPARATOR = ":";

function getSnapshot(): string {
  const root = document.documentElement;
  const palette = isPalette(root.dataset.theme) ? root.dataset.theme : DEFAULT_PALETTE;
  const resolved = root.classList.contains("dark") ? "dark" : "light";
  return `${palette}${STORE_SEPARATOR}${resolved}`;
}

function getServerSnapshot(): string {
  return `${DEFAULT_PALETTE}${STORE_SEPARATOR}light`;
}

function subscribe(onStoreChange: () => void): () => void {
  const observer = new MutationObserver(onStoreChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme", "class"],
  });
  return () => observer.disconnect();
}

function parseSnapshot(snapshot: string): { palette: Palette; resolved: ResolvedMode } {
  const [palette, resolved] = snapshot.split(STORE_SEPARATOR);
  return {
    palette: isPalette(palette) ? palette : DEFAULT_PALETTE,
    resolved: resolved === "dark" ? "dark" : "light",
  };
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const snapshot = React.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const { palette, resolved } = parseSnapshot(snapshot);

  // mode 是「用户意图」，无法从 DOM 反推（DOM 只有最终亮暗），单独存一份
  const [mode, setModeState] = React.useState<Mode>(DEFAULT_MODE);
  const [hydrated, setHydrated] = React.useState(false);

  React.useEffect(() => {
    const stored = readCookie(MODE_COOKIE);
    setHydrated(true);
    if (isMode(stored) && stored !== DEFAULT_MODE) {
      setModeState(stored);
    }
  }, []);

  // mode = system 时跟随系统变化
  React.useEffect(() => {
    if (!hydrated || mode !== "system") return;
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (event: MediaQueryListEvent) => {
      applyTheme(palette, event.matches ? "dark" : "light");
    };
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, [hydrated, mode, palette]);

  const setPalette = React.useCallback(
    (next: Palette) => {
      writeCookie(PALETTE_COOKIE, next);
      // 用户操作只可能发生在水合之后：这里用 DOM 上的真实亮暗，而不是受守卫的 resolvedMode
      applyTheme(next, resolved);
    },
    [resolved],
  );

  const setMode = React.useCallback(
    (next: Mode) => {
      writeCookie(MODE_COOKIE, next);
      setModeState(next);
      applyTheme(palette, next === "system" ? systemMode() : next);
    },
    [palette],
  );

  const value = React.useMemo<ThemeContextValue>(
    () => ({
      palette,
      // 末水合前 mode / resolvedMode 都必须回退到服务端快照值：
      // DOM 里已经是真实主题，而 mode 还没从 Cookie 读回来，
      // 若此时直接用 resolved，会把「跟随系统」误报成当前亮暗（aria / title 文案错位）。
      mode: hydrated ? mode : DEFAULT_MODE,
      resolvedMode: hydrated ? resolved : "light",
      setPalette,
      setMode,
    }),
    [palette, mode, resolved, setPalette, setMode, hydrated],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const context = React.useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme 必须在 <ThemeProvider> 内使用");
  }
  return context;
}

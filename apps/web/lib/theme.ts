/**
 * 双维度主题：色板（mint / kraft / violet / celadon / sakura / ink）× 模式（light / dark / system）。
 *
 * 这是一个纯函数 + 浏览器 API 的小模块，被三处共用：
 * - app/layout.tsx 的内联首帧脚本（逻辑以字符串形式内联，不 import 本文件）
 * - components/theme/theme-provider.tsx（客户端状态）
 * - components/theme/theme-controls.tsx（用户操作入口）
 */

export type Palette = "mint" | "kraft" | "violet" | "celadon" | "sakura" | "ink";
export type Mode = "light" | "dark" | "system";
export type ResolvedMode = "light" | "dark";

export const PALETTE_COOKIE = "maple_palette";
export const MODE_COOKIE = "maple_mode";

export const DEFAULT_PALETTE: Palette = "violet";
export const DEFAULT_MODE: Mode = "system";

export const PALETTES: readonly Palette[] = [
  "mint",
  "kraft",
  "violet",
  "celadon",
  "sakura",
  "ink",
];
export const MODES: readonly Mode[] = ["light", "dark", "system"];

export const PALETTE_OPTIONS: ReadonlyArray<{
  value: Palette;
  label: string;
  hint: string;
  swatch: string;
}> = [
  {
    value: "mint",
    label: "薄荷晨雾",
    hint: "薄荷晨雾：清透绿意、圆角、无衬线",
    swatch: "linear-gradient(145deg, oklch(0.97 0.02 165), oklch(0.55 0.1 166))",
  },
  {
    value: "kraft",
    label: "牛皮纸笺",
    hint: "牛皮纸笺：暖米纸感、细边、衬线",
    swatch: "linear-gradient(145deg, oklch(0.94 0.03 85), oklch(0.42 0.045 62))",
  },
  {
    value: "violet",
    label: "紫藤暮光",
    hint: "紫藤暮光：柔和紫色、玻璃质感、无衬线",
    swatch: "linear-gradient(145deg, oklch(0.96 0.025 292), oklch(0.55 0.16 292))",
  },
  {
    value: "celadon",
    label: "青瓷蓝",
    hint: "青瓷蓝：清透蓝灰、细边、克制玻璃",
    swatch: "linear-gradient(145deg, oklch(0.97 0.02 230), oklch(0.52 0.13 240))",
  },
  {
    value: "sakura",
    label: "樱粉",
    hint: "樱粉：柔粉低饱和、大圆角、轻玻璃",
    swatch: "linear-gradient(145deg, oklch(0.97 0.02 350), oklch(0.56 0.14 350))",
  },
  {
    value: "ink",
    label: "水墨",
    hint: "水墨：黑白极简、墨色主调、利落细边",
    swatch: "linear-gradient(145deg, oklch(0.97 0.002 90), oklch(0.24 0.004 90))",
  },
];

/** Cookie 一年有效，全站可见，SameSite=Lax（Next 的 Server Action / 同站请求可用） */
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export function isPalette(value: unknown): value is Palette {
  return (
    value === "mint" ||
    value === "kraft" ||
    value === "violet" ||
    value === "celadon" ||
    value === "sakura" ||
    value === "ink"
  );
}

export function isMode(value: unknown): value is Mode {
  return value === "light" || value === "dark" || value === "system";
}

/** 读取 Cookie；仅浏览器可用，服务端返回 null */
export function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(
    new RegExp(`(?:^|;\\s*)${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}=([^;]*)`),
  );
  return match ? decodeURIComponent(match[1]) : null;
}

/** 写入 Cookie；仅浏览器可用 */
export function writeCookie(name: string, value: string): void {
  if (typeof document === "undefined") return;
  document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${COOKIE_MAX_AGE}; SameSite=Lax`;
}

/** 把 mode 解析为实际生效的亮暗：system 时读系统偏好 */
export function resolveMode(mode: Mode): ResolvedMode {
  if (mode !== "system") return mode;
  if (typeof window === "undefined") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/** 系统当前偏好；SSR 时按亮色 */
export function systemMode(): ResolvedMode {
  return resolveMode("system");
}

/** 关闭一帧过渡，避免切换主题时整页颜色渐变 */
function suppressTransitionOnce(): void {
  if (typeof document === "undefined") return;
  const { body } = document;
  if (!body) return;
  body.classList.add("theme-switching");
  requestAnimationFrame(() => {
    requestAnimationFrame(() => body.classList.remove("theme-switching"));
  });
}

/**
 * 把主题落到 DOM：`data-theme` + `.dark` + `color-scheme`。
 * 三个位置必须同时改，否则会出现「输入框/滚动条不跟随」的问题。
 */
export function applyTheme(
  palette: Palette,
  resolved: ResolvedMode,
  options: { animate?: boolean } = {},
): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const isDark = resolved === "dark";

  if (options.animate !== false) suppressTransitionOnce();

  root.dataset.theme = palette;
  root.classList.toggle("dark", isDark);
  root.style.colorScheme = isDark ? "dark" : "light";
}

/** 当前 DOM 上的主题（不含 mode 意图，只反映已生效的亮暗） */
export function readDomTheme(): { palette: Palette; resolved: ResolvedMode } {
  if (typeof document === "undefined") {
    return { palette: DEFAULT_PALETTE, resolved: "light" };
  }
  const root = document.documentElement;
  const palette = isPalette(root.dataset.theme) ? root.dataset.theme : DEFAULT_PALETTE;
  return { palette, resolved: root.classList.contains("dark") ? "dark" : "light" };
}

/** 首帧脚本源码：必须在 body 解析前执行，读 Cookie 后同步写 DOM */
export const THEME_INIT_SCRIPT = `(function(){try{
var d=document.documentElement;
function c(n){var m=document.cookie.match(new RegExp("(?:^|;\\\\s*)"+n+"=([^;]*)"));return m?decodeURIComponent(m[1]):null;}
var p=c("${PALETTE_COOKIE}");if(p!=="mint"&&p!=="kraft"&&p!=="violet"&&p!=="celadon"&&p!=="sakura"&&p!=="ink")p="${DEFAULT_PALETTE}";
var m=c("${MODE_COOKIE}");if(m!=="light"&&m!=="dark"&&m!=="system")m="${DEFAULT_MODE}";
var dark=m==="dark"||(m==="system"&&window.matchMedia("(prefers-color-scheme: dark)").matches);
d.dataset.theme=p;d.classList.toggle("dark",dark);d.style.colorScheme=dark?"dark":"light";
}catch(e){}})();`;

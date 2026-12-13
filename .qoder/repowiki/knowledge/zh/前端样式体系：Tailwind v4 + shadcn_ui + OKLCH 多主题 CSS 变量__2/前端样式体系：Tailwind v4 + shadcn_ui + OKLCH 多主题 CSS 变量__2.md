---
kind: frontend_style
name: 前端样式体系：Tailwind v4 + shadcn/ui + OKLCH 多主题 CSS 变量
category: frontend_style
scope:
    - '**'
source_files:
    - apps/web/app/globals.css
    - apps/web/components.json
    - apps/web/postcss.config.mjs
    - apps/web/package.json
    - apps/web/components/theme/theme-provider.tsx
    - apps/web/app/layout.tsx
    - apps/web/lib/theme.ts
    - apps/admin/src/styles/base.css
    - apps/admin/package.json
---

## 1. 系统概览

仓库包含两个独立的前端应用，各自采用不同的样式方案：

- **`apps/web`（Next.js 主站）**：基于 Tailwind CSS v4 (`tailwindcss@4.3.5`) + `@tailwindcss/postcss` 插件，通过 `shadcn/ui` (Radix Nova 风格) 提供基础原子组件，主题色与排版全部由 CSS 自定义属性（CSS Variables）驱动，使用 OKLCH 色彩空间。同时引入 `tw-animate-css`、`@tailwindcss/typography`。
- **`apps/admin`（Vue3 管理后台）**：纯手写轻量 CSS，不引入任何 UI 框架或 CSS 框架，仅用 `:root` 变量 + 语义化 class（`.btn` / `.card` / `.table` / `.modal-*`），Vite 直接编译。

## 2. 关键文件

- `apps/web/app/globals.css` — 全局样式入口，定义 Tailwind 导入、`@theme inline` 命名空间映射、六套同构 token 块（mint/kraft/violet × light/dark）、基础层、氛围层、玻璃拟态组件层、皮肤层微调。
- `apps/web/components.json` — shadcn/ui 配置，`style: "radix-nova"`、`baseColor: "stone"`、`cssVariables: true`、`tsx: true`、`rsc: true`，别名 `ui -> @/components/ui`。
- `apps/web/postcss.config.mjs` — 仅启用 `@tailwindcss/postcss`。
- `apps/web/package.json` — 声明 `tailwindcss`、`@tailwindcss/postcss`、`@tailwindcss/typography`、`tw-animate-css`、`class-variance-authority`、`clsx`、`tailwind-merge`、`shadcn`、`radix-ui`、`lucide-react`。
- `apps/web/components/theme/theme-provider.tsx` — 主题上下文，通过 `MutationObserver` 订阅 `<html>` 的 `data-theme` / `class`，配合 Cookie 持久化 `mode`（light/dark/system）与 `palette`（mint/kraft/violet）。
- `apps/web/app/layout.tsx` — 根布局，`<html data-theme="mint">`，首帧注入 `THEME_INIT_SCRIPT` 避免闪烁，包裹 `ThemeProvider`。
- `apps/web/lib/theme.ts` — 主题常量与 `applyTheme` / `readCookie` / `writeCookie` 等工具（被 provider 与 init script 引用）。
- `apps/admin/src/styles/base.css` — 管理后台自写样式，`:root` 变量 + 语义类名。
- `apps/admin/package.json` — 无 CSS 框架依赖，仅 Vue + Vite。

## 3. 架构与约定

### 3.1 主题系统（web）

- 主题切换通过 `<html data-theme="mint|kraft|violet">` + `<html class="dark">` 组合实现，`globals.css` 中用 `@custom-variant dark (&:where(.dark, .dark *));` 把 `dark` 变体绑定到 `html.dark` 及其后代。
- 所有颜色、圆角、字体、阴影、动画时长都定义为 CSS 变量（如 `--background`、`--primary`、`--radius`、`--font-body`、`--motion-standard`、`--ease-maple`），再通过 `@theme inline { ... }` 映射到 Tailwind 命名空间（`bg-background`、`text-primary`、`rounded-lg`、`font-sans`、`duration-[var(--motion-standard)]` 等）。
- 六套同构 token 块按顺序声明：兜底 `html` → `html[data-theme="mint"]` → `html[data-theme="mint"].dark` → `html[data-theme="kraft"]` → `html[data-theme="kraft"].dark` → `html[data-theme="violet"]` → `html[data-theme="violet"].dark`。注释明确要求“每块必须定义全量 token，漏一个就会掉回 mint light”。
- 色彩统一使用 OKLCH（如 `oklch(0.985 0.008 165)`），半透明混色一律在 `srgb` 空间进行（`color-mix(in srgb, var(--foreground) 18%, transparent)`），注释解释了为何不能在 oklch 里与 `transparent` 混。
- 字体族分三组：`--font-body`（正文）、`--font-title`（标题）、`--font-code`（代码），kraft 主题使用 serif 字体栈（Songti SC / Noto Serif SC / SimSun / Georgia）。
- 动效变量：`--motion-quick: 150ms`、`--motion-standard: 200ms`、`--motion-slow: 250ms`、`--ease-maple: cubic-bezier(0.22, 1, 0.36, 1)`，全局对 `a/button/input/textarea/select` 统一应用。

### 3.2 玻璃拟态与氛围层

- `body::before` 渲染 `--page-glow` 径向渐变辉光，`body::after` 渲染 SVG 噪点纹理（`mix-blend-mode: multiply`，暗色下改为 `screen`），受 `prefers-reduced-transparency` 控制。
- `.glass-panel` / `.glass-bar` / `.toc-panel` / `.editor-surface` / `.bar-pill` / `.glass-title` 等组件类集中在 `@layer components`，通过 `@supports (backdrop-filter: blur(1px))` 做降级，`prefers-reduced-transparency` 下关闭毛玻璃。

### 3.3 皮肤层微调

- `@layer utilities` 中按 `html[data-theme="..."]` 作用域覆盖 shadcn 组件默认（如 `[data-slot="card"]` 的圆角与阴影、`[data-slot="button"]` 的圆角、`[data-slot="badge"]` 字间距），注释说明“仍是 0,2,x 特异性而非 !important”。
- kraft 主题额外禁用 `.title-rule`、改用纸张色块高亮标题。

### 3.4 shadcn/ui 组件组织

- 组件位于 `apps/web/components/ui/`（button、dialog、popover、select、tabs、tooltip、sonner 等），通过 `cn()` + `cva`（class-variance-authority）组合 class，使用 `tailwind-merge` 合并冲突。
- 业务组件按功能分组：`agents/`、`auth/`、`brand/`、`editor/`、`images/`、`journal/`、`layout/`、`markdown/`、`post/`、`search/`、`settings/`、`share/`、`social/`、`theme/`。

### 3.5 管理后台样式约定

- 无 Tailwind / shadcn，纯手写 CSS，`:root` 定义 `--bg` / `--panel` / `--border` / `--text` / `--primary` / `--danger` / `--success` / `--warning` / `--radius` / 侧边栏变量。
- 语义化 class：`.btn` / `.btn-secondary` / `.btn-danger` / `.btn-sm`、`.card`、`.toolbar`、`.table`、`.badge-*`、`.alert-*`、`.modal-mask` / `.modal` / `.modal-header` / `.modal-body` / `.modal-footer`、`.pager`、`.empty`、`.muted`。

## 4. 观察到的约定与约束

- **主题切换入口**：`<html>` 上只允许 `data-theme="mint|kraft|violet"` 与 `class="dark"`；`theme-provider.tsx` 中的 `isPalette` / `isMode` 校验这些值，非法值回退为 `DEFAULT_PALETTE` / `DEFAULT_MODE`。
- **Cookie 键名**：`MODE_COOKIE`（mode: light/dark/system）与 `PALETTE_COOKIE`（palette: mint/kraft/violet），由 `lib/theme.ts` 导出，provider 读写。
- **首帧防闪烁**：`app/layout.tsx` 在 `<head>` 内同步注入 `THEME_INIT_SCRIPT`，确保 `data-theme` 在 body 解析前已设置。
- **降低透明度偏好**：`prefers-reduced-transparency: reduce` 下，`body::after` 噪点隐藏、`.glass-panel` / `.toc-panel` / `.glass-bar` / 下拉/弹出面板的 `backdrop-filter` 全部关闭。
- **滚动条统一口径**：`::-webkit-scrollbar` 固定 10px，`scrollbar-width: thin` + `scrollbar-color` 走 `-moz-appearance` 特性查询，注释说明 Chrome 121+ 不能在全局直接写 `scrollbar-width`。
- **容器宽度语言**：`--container-page: 86rem` 作为全站统一内容容器宽度，注释指出“调宽窄只改这一行”，编辑器外壳 `max-w-[86rem]` 与之对齐。
- **过渡时间统一**：交互元素统一使用 `var(--motion-standard)` 与 `var(--ease-maple)`；主题切换时给 `body.theme-switching` 加 `transition: none !important` 抑制整页过渡。
- **中文排版**：`line-break: strict`、`text-spacing-trim: space-all`、`font-kerning: normal`，标题 `letter-spacing: -0.012em` 与 `text-wrap: balance`。
- **管理后台不使用框架**：`apps/admin/package.json` 无任何 CSS 框架依赖，`base.css` 顶部注释明确“自写轻量 CSS，不引入 UI 框架”。
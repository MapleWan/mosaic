---
kind: frontend_style
name: Web 端 Tailwind v4 + shadcn/ui 主题系统与管理后台原生 CSS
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
    - apps/admin/src/styles/base.css
---

## 1. 使用的系统与工具

- **框架**：`apps/web` 基于 Next.js 16（App Router），`apps/admin` 基于 Vue 3 + Vite。
- **样式引擎**：Tailwind CSS v4（`@tailwindcss/postcss` + `tailwindcss` 4.3.5），通过 `postcss.config.mjs` 仅注册该插件；同时引入 `tw-animate-css`、`@tailwindcss/typography`。
- **组件库**：shadcn/ui（`shadcn` CLI + `radix-ui` 1.8.1 + `class-variance-authority` + `clsx` + `tailwind-merge`），图标使用 `lucide-react`。shadcn 配置位于 `apps/web/components.json`，style 为 `radix-nova`，baseColor 为 `stone`，CSS 变量开启，别名 `components/@/components`、`ui/@/components/ui`、`utils/@/lib/utils`。
- **管理后台**：`apps/admin` 不引入 UI 框架，自写轻量 CSS（`src/styles/base.css`）+ 少量内联 class。

## 2. 关键文件

- `apps/web/app/globals.css` — 全局 token、六套主题（mint/kraft/violet × light/dark）、基础层、氛围层、玻璃拟态、皮肤微调。
- `apps/web/components.json` — shadcn/ui 配置（schema、style、aliases、iconLibrary=lucide）。
- `apps/web/postcss.config.mjs` — 仅启用 `@tailwindcss/postcss`。
- `apps/web/package.json` — 声明 tailwindcss、@tailwindcss/postcss、@tailwindcss/typography、tw-animate-css、shadcn、radix-ui、lucide-react 等依赖。
- `apps/web/components/theme/theme-provider.tsx` — 主题上下文（palette/mode/resolvedMode），MutationObserver 订阅 `<html>` 的 `data-theme` / `class`。
- `apps/web/lib/theme.ts` — 主题常量（`DEFAULT_MODE`、`DEFAULT_PALETTE`、`MODE_COOKIE`、`PALETTE_COOKIE`、`applyTheme`、`systemMode` 等）与初始化脚本 `THEME_INIT_SCRIPT`。
- `apps/web/app/layout.tsx` — 根布局，注入 `THEME_INIT_SCRIPT`，设置 `<html data-theme="mint">`，包裹 `ThemeProvider`。
- `apps/admin/src/styles/base.css` — 管理后台原生 CSS 变量与组件样式。

## 3. 架构与设计约定

### 3.1 设计令牌（Design Tokens）

所有颜色、圆角、字体、间距以 CSS 自定义属性形式定义在 `globals.css` 的 `@theme inline { ... }` 块中，映射到 Tailwind 命名空间（如 `--color-background: var(--background)`、`--radius-*`、`--font-sans` 等）。注释明确说明必须使用 `inline`，否则 `[data-theme]` 上的覆盖会失效。

### 3.2 多主题策略

采用 `html[data-theme="..."]` + `.dark` class 的组合，共六套同构 token 块：`mint`、`kraft`、`violet` 各含 light/dark 两套，顺序即优先级。每块必须定义全量 token，漏一个就会掉回 mint light。默认兜底是 `html` 选择器（mint light）。

- 主题切换由 `lib/theme.ts` 的 `applyTheme(palette, mode)` 写入 Cookie 并修改 DOM，`theme-provider.tsx` 用 `useSyncExternalStore` + `MutationObserver` 同步 React 状态。
- 首帧防闪烁：`layout.tsx` 在 `<head>` 中注入 `THEME_INIT_SCRIPT`，在 body 解析前同步主题。
- 支持 `prefers-color-scheme` 跟随系统（`mode === "system"`）。

### 3.3 分层组织

`globals.css` 按注释分节：
1. Token → Tailwind 命名空间映射（`@theme inline`）
2. 六套主题 token 块
3. `@layer base` — 滚动条、排版、过渡、`:focus-visible`
4. 氛围层 — `body::before` 辉光、`body::after` 噪点
5. `@layer components` — `.glass-panel`、`.editor-surface`、`.toc-panel`、`.glass-bar`、`.bar-pill`、`.glass-title`
6. `@layer utilities` — 按 `data-theme` 作用域微调 shadcn 组件（卡片圆角、悬停阴影、按钮圆角等）

### 3.4 玻璃拟态与可访问性

- 玻璃效果通过 `backdrop-filter: blur() saturate()` 实现，并用 `@supports` 降级到不透明底色保底；`prefers-reduced-transparency` 下关闭毛玻璃。
- 半透明一律在 `srgb` 空间与 `transparent` 混合（`color-mix(in srgb, ..., transparent)`），避免 oklch 色相偏移。
- 统一滚动条口径（WebKit 伪元素 + Firefox `-moz-appearance`），`scrollbar-gutter: stable` 防止布局抖动。
- 交互过渡统一使用 `var(--motion-standard)` + `var(--ease-maple)`，主题切换时通过 `body.theme-switching` 抑制整页过渡。

### 3.5 管理后台风格

`apps/admin/src/styles/base.css` 使用独立的 CSS 变量（`--bg`、`--panel`、`--border`、`--primary`、`--danger`、`--success`、`--warning`、`--radius`、`--sidebar-*`），提供 `.btn`、`.card`、`.table`、`.badge`、`.alert`、`.modal-*`、`.pager` 等类名，无 Tailwind、无 UI 框架。

## 4. 观察到的约定与约束

- **Tailwind v4 写法**：使用 `@import "tailwindcss"` 而非 `@tailwind base/components/utilities`；`postcss.config.mjs` 只注册 `@tailwindcss/postcss`。
- **Token 必须完整**：`globals.css` 注释要求每个主题块定义全部 token，否则回退到 mint light。
- **`@theme inline` 不可省略**：注释说明省略会导致 `[data-theme]` 覆盖失效。
- **主题选择器带 `html` 前缀**：utilities 层使用 `html[data-theme="..."] [data-slot="..."]` 以压过组件默认样式，且不用 `!important`。
- **半透明混色限定 srgb 空间**：多处注释强调必须在 `srgb` 空间与 `transparent` 混合，禁止在 oklch 中混入 `transparent`。
- **降低透明度偏好**：`prefers-reduced-transparency: reduce` 下关闭毛玻璃、噪点背景。
- **shadcn 组件路径**：通过 `components.json` 的 aliases 固定为 `@/components/ui/*`，新增组件应经 `shadcn add` 生成。
- **管理后台不使用 Tailwind/shadcn**：`base.css` 顶部注释写明“自写轻量 CSS，不引入 UI 框架”。
- **字体栈**：正文使用 `--font-body`（sans-serif + PingFang SC/Hiragino Sans GB/Microsoft YaHei/Noto Sans SC），标题使用 `--font-title`，代码使用 `--font-code`；kraft 主题改用 serif 字体栈。
- **内容容器宽度**：`--container-page: 86rem` 作为全站统一最大宽度，顶栏/正文/footer/loading 共用。
- **过渡时间**：统一使用 `--motion-quick` (150ms)、`--motion-standard` (200ms)、`--motion-slow` (250ms) 与 `--ease-maple` (cubic-bezier(0.22, 1, 0.36, 1))。
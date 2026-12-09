---
kind: frontend_style
name: 前端样式体系：Tailwind v4 + shadcn/ui + OKLCH 多主题 Token
category: frontend_style
scope:
    - '**'
source_files:
    - apps/web/app/globals.css
    - apps/web/components.json
    - apps/web/postcss.config.mjs
    - apps/web/lib/theme.ts
    - apps/web/components/theme/theme-provider.tsx
    - apps/web/components/theme/theme-controls.tsx
    - apps/admin/src/styles/base.css
---

## 1. 整体方案

仓库包含两个前端应用，各自采用不同的样式体系：

- **`apps/web`（Next.js 主站）**：基于 Tailwind CSS v4 (`tailwindcss@4.3.5`) + `@tailwindcss/postcss`，通过 `components.json` 以 shadcn/ui 的 `radix-nova` 风格初始化，组件位于 `components/ui/`。CSS 入口为 `app/globals.css`，使用 `@import "tailwindcss"`、`@import "tw-animate-css"`、`@import "shadcn/tailwind.css"`，并启用 `@plugin "@tailwindcss/typography"`。
- **`apps/admin`（Vue3 管理后台）**：纯手写轻量 CSS，不引入 UI 框架，样式集中在 `src/styles/base.css`，配合 Vue SFC 内联 `<style>`。

## 2. 关键文件

- `apps/web/app/globals.css` — 全局 token、主题块、基础层、氛围层、玻璃拟态、皮肤层微调。
- `apps/web/components.json` — shadcn/ui 配置（`style: "radix-nova"`、`baseColor: "stone"`、`cssVariables: true`、`iconLibrary: "lucide"`）。
- `apps/web/postcss.config.mjs` — 仅注册 `@tailwindcss/postcss`。
- `apps/web/lib/theme.ts` — 主题逻辑（色板 × 亮暗双维度、Cookie 持久化、`applyTheme` 写入 `data-theme` / `.dark` / `colorScheme`）。
- `apps/web/components/theme/theme-provider.tsx` — React Context + `MutationObserver` 同步 DOM 主题状态。
- `apps/web/components/theme/theme-controls.tsx` — 用户切换主题的入口。
- `apps/admin/src/styles/base.css` — 管理后台 CSS 变量与基础组件样式。

## 3. 架构与约定

### 3.1 主题系统（web）

- **双维度主题**：`Palette = "mint" | "kraft" | "violet"` × `Mode = "light" | "dark" | "system"`（见 `lib/theme.ts`）。默认色板 `mint`，默认模式 `system`。
- **Token 定义方式**：`globals.css` 中用 `@theme inline { ... }` 把 CSS 变量映射到 Tailwind 命名空间（`--color-*`、`--radius-*`、`--font-*`、`--container-page` 等），随后按 `html → mint → mint.dark → kraft → kraft.dark → violet → violet.dark` 顺序逐块声明全量 CSS 变量（`--background`、`--primary`、`--chart-*`、`--sidebar-*`、`--glass-*`、`--page-glow`、`--noise-opacity`、`--motion-*`、`--ease-maple` 等）。
- **暗色变体**：通过 `@custom-variant dark (&:where(.dark, .dark *));` 自定义，注释强调「必须在 import 之后声明」。
- **作用域机制**：所有主题规则以 `html[data-theme="..."]` 或 `html[data-theme="..."].dark` 作为选择器前缀，避免污染 shadcn 组件默认样式。
- **运行时切换**：`applyTheme()` 同时设置 `root.dataset.theme`、`root.classList.toggle("dark", isDark)`、`root.style.colorScheme`，三者缺一不可（注释说明否则输入框/滚动条不跟随）。
- **首帧防闪烁**：`THEME_INIT_SCRIPT` 是内联在 HTML 中的自执行脚本，在 body 解析前读取 Cookie 并同步写 DOM；客户端 `ThemeProvider` 用 `useSyncExternalStore` + `MutationObserver` 订阅 `data-theme` / `class` 变化。
- **过渡抑制**：切换主题时给 `body` 加 `theme-switching` class，配合 `@layer base` 中 `transition: none !important` 关闭整页过渡。
- **无障碍回退**：多处使用 `@media (prefers-reduced-transparency: reduce)` 关闭毛玻璃效果。

### 3.2 设计 Token 与视觉语言

- **颜色模型**：全部使用 `oklch(...)` 表达，保证感知均匀的色彩空间。
- **字体族**：`--font-body` / `--font-title` / `--font-code` 三套字体变量，随主题变化（mint/violet 用无衬线 + 中文苹方/微软雅黑/Noto Sans SC；kraft 用衬线 + 宋体/Noto Serif SC）。
- **圆角**：`--radius` 由主题决定（mint/violet 为 `0.75rem`，kraft 为 `0.375rem`），并通过 `--radius-sm/md/lg/xl/2xl/3xl/4xl` 派生。
- **容器宽度**：`--container-page: 86rem`，注释说明这是全站统一内容容器宽度，顶栏/各页/footer/loading 共用。
- **动效**：`--motion-quick: 150ms`、`--motion-standard: 200ms`、`--motion-slow: 250ms`、`--ease-maple: cubic-bezier(0.22, 1, 0.36, 1)`。
- **氛围层**：`body::before` 渲染 `--page-glow` 径向渐变辉光，`body::after` 叠加 SVG 噪点纹理（`--noise-opacity` 控制，kraft 主题开启 `0.035`）。
- **玻璃拟态**：`.glass-panel` / `.glass-bar` / `.toc-panel` / `.editor-surface` / `.bar-pill` / `.glass-title` 等类集中定义，半透明一律使用 `color-mix(in srgb, ..., transparent)`（注释解释不能在 oklch 中与 transparent 混，否则会改变色相）。

### 3.3 shadcn/ui 集成

- 通过 `components.json` 的 `aliases` 将 `ui` 指向 `@/components/ui`，`utils` 指向 `@/lib/utils`。
- 组件位于 `apps/web/components/ui/`（button、card、dialog、dropdown-menu、select、tabs、tooltip 等），均基于 Radix Primitive + Tailwind 工具类。
- 皮肤层通过 `@layer utilities` 中 `html[data-theme="..."] [data-slot="card"]` 等选择器覆盖 shadcn 组件默认圆角/阴影，注释明确「不改 shadcn 组件默认」。

### 3.4 管理后台（admin）

- 独立 CSS 变量体系（`--bg`、`--panel`、`--border`、`--text`、`--primary`、`--danger`、`--success`、`--warning`、`--radius`、`--sidebar-*`），无主题切换能力。
- 提供 `.btn`、`.btn-secondary`、`.btn-danger`、`.btn-sm`、`.card`、`.table`、`.badge-*`、`.alert-*`、`.modal-*`、`.pager` 等基础类。
- 表单元素统一 `input/textarea/select` 样式，focus 使用 `color-mix(in srgb, var(--primary) 30%, transparent)` 描边。

## 4. 观察到的约定与约束

- `globals.css` 中主题块的顺序即优先级顺序，注释要求每块必须定义全量 token，漏一个就会掉回 mint light。
- `@custom-variant dark` 必须在 `@import` 之后声明，且需同时覆盖 `.dark` 自身与后代（`&:where(.dark, .dark *)`）。
- `applyTheme()` 必须同时修改 `data-theme`、`.dark` class、`colorScheme` 三个位置，否则会出现输入框/滚动条不跟随的问题。
- 半透明混合必须使用 `color-mix(in srgb, ..., transparent)`，禁止在 oklch 中与 `transparent` 混合。
- 主题切换时通过 `body.theme-switching` 关闭所有 transition，避免整页颜色渐变。
- 降低透明度偏好下（`prefers-reduced-transparency: reduce`）需关闭毛玻璃与噪点。
- 管理后台不使用 UI 框架，所有样式写在 `base.css` 中，组件通过组合这些基础类构建。
- 滚动条统一口径：WebKit 走伪元素，Firefox 走 `-moz-appearance` 特性查询，注释说明 Chrome 121+ 遇到 `scrollbar-width` 会忽略 `::-webkit-scrollbar`。
- 卡片交互悬停效果（`card-interactive`）在 mint 与 violet 主题下上浮 + 投影，kraft 主题改为边框高亮。
- 标题高亮在 kraft 主题下改用纸张色块而非渐变下划线（`.glass-title` 被重写）。

## 5. 依赖清单（web）

`tailwindcss@4.3.5`、`@tailwindcss/postcss@4.3.5`、`@tailwindcss/typography@0.5.20`、`tw-animate-css@1.4.0`、`tailwind-merge@3.7.1`，以及 shadcn/ui 生成的 `shadcn/tailwind.css`。
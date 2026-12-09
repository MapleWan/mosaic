---
kind: frontend_style
name: 前端样式体系：Tailwind v4 + shadcn/ui 多主题与 Vue3 管理后台原生 CSS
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
    - apps/web/package.json
    - apps/admin/src/styles/base.css
---

## 1. 系统概览

本仓库包含两个独立的前端应用，各自采用不同的样式方案：

- **`apps/web`（Next.js 主站）**：基于 Tailwind CSS v4 + shadcn/ui（Radix Nova 风格）+ `tw-animate-css` + `@tailwindcss/typography`，通过 CSS 变量实现三套色板 × 亮暗双模式的运行时主题切换。
- **`apps/admin`（Vue3 管理后台）**：不使用 UI 框架，直接以原生 CSS 在 `src/styles/base.css` 中用 `:root` 变量定义设计令牌，手写按钮、表格、弹窗等基础组件样式。

构建管线由 `postcss.config.mjs` 驱动，仅注册 `@tailwindcss/postcss`；`apps/web/package.json` 声明了 `tailwindcss`、`@tailwindcss/postcss`、`@tailwindcss/typography`、`tw-animate-css`、`class-variance-authority`、`clsx`、`tailwind-merge`、`shadcn` 等依赖。`apps/admin` 无 Tailwind 依赖，纯原生 CSS。

## 2. 关键文件

- `apps/web/app/globals.css` — 全局样式入口，承载主题 token、基础层、氛围层、玻璃拟态、皮肤层与 prose 正文样式。
- `apps/web/components.json` — shadcn/ui 配置，`style: "radix-nova"`、`baseColor: "stone"`、`cssVariables: true`、`iconLibrary: "lucide"`，别名 `ui -> @/components/ui`。
- `apps/web/postcss.config.mjs` — PostCSS 配置，仅启用 `@tailwindcss/postcss`。
- `apps/web/lib/theme.ts` — 主题逻辑核心：`Palette = "mint" | "kraft" | "violet"`、`Mode = "light" | "dark" | "system"`、Cookie 读写、`applyTheme()` 写入 `data-theme` / `.dark` / `colorScheme`。
- `apps/web/components/theme/theme-provider.tsx` — React Context + `useSyncExternalStore` + `MutationObserver` 订阅 DOM 的 `data-theme` 与 `class`，提供 `setPalette` / `setMode`。
- `apps/web/components/theme/theme-controls.tsx` — 用户切换主题/色板的交互入口。
- `apps/admin/src/styles/base.css` — 管理后台全部样式，`:root` 定义 `--bg`、`--panel`、`--border`、`--text`、`--primary`、`--danger`、`--success`、`--warning`、`--radius`、侧边栏与状态色。

## 3. 架构与约定

### 3.1 主题模型（web）

主题由**色板（palette）** × **模式（mode）** 二维组合：

- 色板：`mint`（薄荷晨雾）、`kraft`（牛皮纸笺）、`violet`（紫藤暮光），默认 `mint`。
- 模式：`light` / `dark` / `system`，默认 `system`。

`globals.css` 中按固定顺序定义六组 token 块：`html`（兜底 mint light）→ `html[data-theme="mint"]` → `html[data-theme="mint"].dark` → `kraft` → `kraft.dark` → `violet` → `violet.dark`。注释明确要求「每块必须定义全量 token，漏一个就会掉回 mint light」——这是通过 CSS 级联顺序保证的强制约束。

所有颜色、圆角、字体、图表色、sidebar 色均通过 `@theme inline { --color-* }` 映射到 CSS 变量（如 `--background`、`--primary`、`--radius`、`--font-body` 等），并额外暴露 `--container-page`（86rem）作为全站统一内容容器宽度。

### 3.2 主题切换流程

1. `app/layout.tsx` 内联首帧脚本（`THEME_INIT_SCRIPT`）在 body 解析前读取 Cookie 并同步写 `data-theme` / `.dark` / `colorScheme`，避免闪烁。
2. 客户端 `ThemeProvider` 用 `useSyncExternalStore` 订阅 DOM 变化，`MutationObserver` 监听 `documentElement` 的 `data-theme` 与 `class`，任何地方直接改 DOM 都能让 React 同步。
3. `applyTheme(palette, resolved)` 同时设置 `data-theme`、`.dark` class 与 `colorScheme`，三者缺一不可（否则输入框/滚动条不跟随）。
4. `mode === "system"` 时通过 `matchMedia("(prefers-color-scheme: dark)")` 监听系统偏好变化。
5. 切换时给 `body` 加 `theme-switching` class 抑制整页过渡，一帧后移除。

### 3.3 样式分层（web）

`globals.css` 使用 Tailwind v4 的 `@layer` 组织：

- `@layer base`：全局重置、滚动条、`html`/`body`、标题、选择高亮、统一过渡（150–250ms，`--motion-standard` + `--ease-maple`）、`:focus-visible`。
- 氛围层：`body::before` 背景辉光（`--page-glow`）、`body::after` SVG 噪点（`--noise-opacity`，暗色下 `mix-blend-mode: screen`）。
- `@layer components`：`.glass-panel`、`.toc-panel`、`.glass-bar`、`.glass-bar-inline`、`.bar-pill`、`.glass-title` 等玻璃拟态组件，配合 `@supports (backdrop-filter)` 渐进增强，并在 `prefers-reduced-transparency` 下回退为实色。
- `@layer utilities`：按 `data-theme` 作用域微调 shadcn 组件（卡片圆角、悬停阴影、kraft 小圆角、标题高亮替换为纸张色块等），注释说明其优先级高于组件默认但仍是 0,2,x 特异性而非 `!important`。
- prose 正文：`.prose-maple` 放在 `utilities` 层，避免被 typography 插件覆盖。

### 3.4 管理后台样式（admin）

`apps/admin/src/styles/base.css` 是独立的轻量 CSS 系统，未引入任何 UI 库：

- 设计令牌集中在 `:root`（`--bg`、`--panel`、`--border`、`--text`、`--primary`、`--danger`、`--success`、`--warning`、`--radius`、侧边栏相关变量）。
- 组件类：`.btn` / `.btn-secondary` / `.btn-danger` / `.btn-sm`、`.field`、`.card`、`.toolbar`、`.table`、`.badge-*`、`.alert-*`、`.modal-*`、`.pager`。
- 表单元素统一 `padding: 8px 10px`、`border: 1px solid var(--border)`、`border-radius: var(--radius)`，聚焦态用 `outline: 2px solid color-mix(in srgb, var(--primary) 30%, transparent)`。
- 按钮 hover 使用 `--primary-hover` / `--danger-hover` 等二级变量。

## 4. 约定与约束

- **Tailwind v4 单入口**：`apps/web` 仅通过 `@import "tailwindcss"` 在 `globals.css` 中引入，`postcss.config.mjs` 只注册 `@tailwindcss/postcss`，无传统 `tailwind.config.*` 文件（`components.json` 中 `tailwind.config` 为空字符串）。
- **主题 token 完整性**：`globals.css` 注释要求每个 `data-theme` 块必须定义全量 token，否则回退到 mint light。
- **`data-theme` 与 `.dark` 双标记**：`applyTheme()` 必须同时写入 `data-theme`、`.dark` class 和 `colorScheme`，三者缺一不可。
- **`theme-switching` 抑制过渡**：切换主题时在 `body` 上添加 `theme-switching` class 禁用所有过渡，避免整页颜色渐变。
- **`prefers-reduced-transparency` 回退**：玻璃拟态（`.glass-panel`、`.toc-panel`、`.glass-bar`）在支持 `backdrop-filter` 时才启用模糊，否则回退为实色底色；`body::after` 噪点在 `reduce` 媒体查询下隐藏。
- **sRGB 混色语义**：注释强调半透明必须在 sRGB 空间与 `transparent` 混合（`color-mix(in srgb, ..., transparent)`），不能在 oklch 中混合，否则会改变色相。
- **shadcn/ui 配置**：`components.json` 固定 `style: "radix-nova"`、`baseColor: "stone"`、`cssVariables: true`、`iconLibrary: "lucide"`，组件通过 `@/components/ui` 别名引用。
- **管理后台禁止引入 UI 框架**：`base.css` 顶部注释明确「自写轻量 CSS，不引入 UI 框架」，所有组件样式手写。
- **字体与排版**：`mint`/`violet` 使用无衬线体（含 PingFang SC、Noto Sans SC），`kraft` 使用衬线体（Songti SC、Noto Serif SC、SimSun）；正文行高 1.7，标题字间距 -0.012em，中文标点启用 `line-break: strict` 与 `text-spacing-trim: space-all`。
- **统一过渡时间**：全局对 `a/button/summary/[role="button"]/input/textarea/select` 应用 150–250ms 过渡，缓动为 `--ease-maple`（`cubic-bezier(0.22, 1, 0.36, 1)`）。
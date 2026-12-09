---
kind: frontend_style
name: 前端样式体系：Tailwind v4 + shadcn/ui + OKLCH 多主题 CSS 变量
category: frontend_style
scope:
    - '**'
source_files:
    - apps/web/app/globals.css
    - apps/web/postcss.config.mjs
    - apps/web/components.json
    - apps/web/package.json
    - apps/admin/src/styles/base.css
---

## 1. 使用的系统与工具

仓库包含两个独立的前端应用，各自采用不同的样式方案：

- **`apps/web`（Next.js 主站）**：基于 Tailwind CSS v4（`tailwindcss@4.3.5`），通过 `postcss.config.mjs` 引入 `@tailwindcss/postcss`；使用 shadcn/ui（`components.json` 中 `style: "radix-nova"`、`baseColor: "stone"`、`cssVariables: true`）作为基础组件库，底层依赖 Radix UI 与 `class-variance-authority` / `clsx` / `tailwind-merge` / `cn`。动画由 `tw-animate-css` 提供，排版插件为 `@tailwindcss/typography`。
- **`apps/admin`（Vue3 管理后台）**：不使用任何 UI 框架或 CSS 预处理器，仅用一份手写 CSS `src/styles/base.css`，通过 `:root` 中的 CSS 自定义属性（`--bg`、`--panel`、`--primary`、`--danger`、`--radius` 等）集中管理设计令牌。

## 2. 关键文件

- `apps/web/app/globals.css`（约 1695 行）——全局样式与主题 token 的唯一来源
- `apps/web/postcss.config.mjs` —— PostCSS 配置，仅启用 `@tailwindcss/postcss`
- `apps/web/components.json` —— shadcn/ui 的 schema 与别名映射（`@/components/ui` → `components/ui`）
- `apps/web/package.json` —— 列出 `tailwindcss`、`@tailwindcss/postcss`、`@tailwindcss/typography`、`shadcn`、`tw-animate-css`、`radix-ui`、`lucide-react` 等样式相关依赖
- `apps/admin/src/styles/base.css` —— 管理后台全部样式（按钮、表格、弹窗、分页等）

## 3. 架构与设计约定

### 3.1 主题系统（`globals.css`）

主题通过 `html[data-theme="..."]` 选择器 + CSS 自定义属性实现，共定义三套主题：**mint**（薄荷）、**kraft**（纸张）、**violet**（紫藤暮光），每套均含 light/dark 两种变体，加上一个兜底的 `html` 默认值，合计七组 token 块。

- 颜色、圆角、字体、图表色、侧边栏色、玻璃拟态参数、页面辉光、噪点透明度、动效时长等全部以 `--xxx` 变量声明在对应 `html[data-theme]` 块内。
- 通过 `@theme inline { ... }` 将 CSS 变量映射到 Tailwind 命名空间（如 `--color-background`、`--font-sans`、`--radius-*`、`--container-page`），使 Tailwind 类名可直接消费这些变量。
- 使用 `@custom-variant dark (&:where(.dark, .dark *));` 定义暗色变体，注释强调“必须在 import 之后声明”。
- 六套主题的声明顺序即优先级顺序，注释明确要求“每块必须定义全量 token，漏一个就会掉回 mint light”。

### 3.2 分层组织（`@layer`）

`globals.css` 按语义分节：
1. Token → Tailwind 命名空间映射（`@theme inline`）
2. 六套同构 token 块
3. `@layer base`：滚动条统一口径、`html`/`body`/标题基线、中文标点断行、交互过渡（`var(--motion-standard)` + `var(--ease-maple)`）、`focus-visible` 描边、主题切换时 `body.theme-switching` 抑制过渡
4. 氛围层：`body::before` 页面辉光、`body::after` SVG 噪点（`mix-blend-mode` 随 `.dark` 切换，`prefers-reduced-transparency` 下隐藏）
5. `@layer components`：`.glass-panel`、`.editor-surface`、`.toc-panel`、`.glass-bar`、`.glass-bar-inline`、`.bar-pill`、`.glass-title` 等玻璃拟态与条状控件，大量使用 `color-mix(in srgb, ..., transparent)` 做半透明，并用 `@supports (backdrop-filter: ...)` 与 `prefers-reduced-transparency` 做降级
6. `@layer utilities`：按 `data-theme` 作用域对 shadcn 组件做皮肤微调（卡片圆角、悬停上浮、阴影、按钮圆角、badge 字间距、kraft 下的高亮改为纸色块等），注释说明“写在 utilities 层：皮肤要能压过组件默认……仍是 0,2,x 特异性而非 !important”

### 3.3 玻璃拟态与可访问性

- 所有半透明背景一律在 sRGB 空间与 `transparent` 混合（注释解释了 oklch 混 transparent 会偏色的原因）。
- 毛玻璃效果通过 `@supports (backdrop-filter: blur(1px))` 升级，并在 `prefers-reduced-transparency: reduce` 下回退为不透明底色 + 边框。
- 滚动条在 WebKit 与 Firefox 分别处理，避免 Chrome 121+ 忽略 `::-webkit-scrollbar` 的问题。

### 3.4 管理后台样式约定

`apps/admin/src/styles/base.css` 顶部注释明确“自写轻量 CSS，不引入 UI 框架”，约定：
- 所有令牌集中在 `:root`（`--bg`、`--panel`、`--border`、`--text`、`--primary`、`--danger`、`--success`、`--warning`、`--radius`、`--sidebar-*`）
- 组件类名使用 BEM 风格前缀：`.btn`、`.btn-secondary`、`.btn-danger`、`.btn-sm`、`.card`、`.toolbar`、`.table`、`.badge-*`、`.alert-error/.alert-success`、`.modal-mask/.modal/.modal-header/.modal-body/.modal-footer`、`.pager`、`.empty`、`.muted`
- 表单元素统一 `padding: 8px 10px`、`border: 1px solid var(--border)`、`border-radius: var(--radius)`，聚焦态使用 `outline: 2px solid color-mix(in srgb, var(--primary) 30%, transparent)`

## 4. 观察到的约束与规则

- **主题 token 完整性**：`globals.css` 注释要求每个 `html[data-theme]` 块必须定义全量 token，否则回退到 mint light（由 CSS 级联保证）。
- **暗色变体声明位置**：`@custom-variant dark` 必须在 `@import` 之后声明，且需同时覆盖 `.dark` 自身与后代（`&:where(.dark, .dark *)`）。
- **主题优先级**：`html → mint → mint.dark → kraft → kraft.dark → violet → violet.dark` 的声明顺序即优先级顺序。
- **皮肤层不得用 `!important`**：`utilities` 层注释明确“仍是 0,2,x 特异性而非 !important”，通过 `html[data-theme]` 前缀提升特异性。
- **半透明必须用 sRGB 混合**：多处注释强制要求 `color-mix(in srgb, ..., transparent)`，禁止在 oklch 中混入 `transparent`。
- **降低透明度偏好**：所有毛玻璃（`.glass-panel`、`.toc-panel`、`.glass-bar`、浮层 `[data-slot="select-content"]` 等）均在 `prefers-reduced-transparency: reduce` 下关闭 `backdrop-filter` 并回退为不透明底色。
- **管理后台禁用 UI 框架**：`base.css` 首行注释“自写轻量 CSS，不引入 UI 框架”，因此该应用不依赖 shadcn/tailwind。
- **shadcn 组件入口**：`components.json` 固定 `css: "app/globals.css"`、`aliases.ui: "@/components/ui"`，新增组件应放入 `components/ui` 并通过 shadcn CLI 生成。
- **容器宽度统一**：`--container-page: 86rem` 是全站统一的页面内容宽度，注释指出顶栏、各页、footer、loading 共用此语言，编辑器外壳 `max-w-[86rem]` 与之对齐。
- **字体栈**：mint/violet 使用无衬线（PingFang SC / Hiragino Sans GB / Microsoft YaHei / Noto Sans SC），kraft 使用衬线（Songti SC / Noto Serif SC / SimSun / Georgia / Times New Roman），代码统一使用 `ui-monospace` 系。
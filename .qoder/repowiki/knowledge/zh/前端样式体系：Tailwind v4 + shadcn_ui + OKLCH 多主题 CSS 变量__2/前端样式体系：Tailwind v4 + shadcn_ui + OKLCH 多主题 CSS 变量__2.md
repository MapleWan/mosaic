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
    - apps/web/lib/theme.ts
    - apps/web/components/theme/theme-provider.tsx
    - apps/web/app/layout.tsx
    - apps/admin/src/styles/base.css
---

## 1. 系统概览

仓库包含两个前端应用，各自采用不同的样式方案：

- **`apps/web`（Next.js 主站）**：基于 Tailwind CSS v4（`@import "tailwindcss"`）、shadcn/ui（Radix Nova 风格）、`tw-animate-css`、`@tailwindcss/typography`。所有设计令牌以 CSS `oklch()` 变量形式定义在 `app/globals.css`，通过 `html[data-theme]` 与 `.dark` 类切换主题。
- **`apps/admin`（Vue3 管理后台）**：自写轻量 CSS，不引入 UI 框架，仅使用原生 CSS 变量（`--bg`、`--primary` 等）+ BEM 风格类名（`.btn`、`.card`、`.table`、`.modal`），集中定义于 `src/styles/base.css`。

## 2. 关键文件

- `apps/web/app/globals.css` — 全局样式入口，承载 Tailwind 导入、`@theme inline` 命名空间映射、六套主题 token 块、基础层、氛围层、玻璃拟态组件、皮肤层微调。
- `apps/web/components.json` — shadcn/ui 配置（`style: "radix-nova"`、`baseColor: "stone"`、`cssVariables: true`、`iconLibrary: "lucide"`、别名 `ui -> @/components/ui`）。
- `apps/web/postcss.config.mjs` — 仅启用 `@tailwindcss/postcss` 插件。
- `apps/web/lib/theme.ts` — 主题纯函数库：`Palette = "mint" | "kraft" | "violet"`、`Mode = "light" | "dark" | "system"`，Cookie 持久化（`maple_palette` / `maple_mode`），`applyTheme()` 同时写入 `data-theme`、`.dark` 类与 `colorScheme`。
- `apps/web/components/theme/theme-provider.tsx` — React Context + `useSyncExternalStore` + `MutationObserver` 订阅 DOM 变化，作为主题唯一事实来源。
- `apps/web/app/layout.tsx` — 根布局，内联 `THEME_INIT_SCRIPT` 首帧脚本避免闪烁，默认 `data-theme="mint"`。
- `apps/admin/src/styles/base.css` — 管理后台全部样式（CSS 变量 + 手写组件类）。

## 3. 架构与约定

### 3.1 主题系统（web）

- **三套色板 × 亮/暗模式**：`mint`（薄荷晨雾，无衬线，大圆角）、`kraft`（牛皮纸笺，衬线，小圆角）、`violet`（紫藤暮光，无衬线，玻璃质感）。每套均提供 light 与 dark 两套 token。
- **Token 组织方式**：`@theme inline { ... }` 中把 CSS 变量映射为 Tailwind 语义命名（`--color-background`, `--color-primary`, `--radius-*`, `--font-*`），随后按 `html` → `html[data-theme="mint"]` → `html[data-theme="mint"].dark` → `kraft` → `kraft.dark` → `violet` → `violet.dark` 的顺序声明完整 token 块，注释明确说明「顺序与特异性即优先级」「每块必须定义全量 token，漏一个就会掉回 mint light」。
- **作用域控制**：皮肤层微调写在 `@layer utilities`，选择器带 `html[data-theme="..."]` 前缀以压过 shadcn 组件默认值，但不用 `!important`。
- **运行时切换**：`lib/theme.ts` 的 `applyTheme()` 同步设置 `documentElement.dataset.theme`、`classList.toggle('dark')`、`style.colorScheme`；`theme-provider.tsx` 用 `MutationObserver` 监听这两个属性变化，使 React 状态与 DOM 保持双向一致。
- **首帧防闪烁**：`layout.tsx` 在 `<head>` 中内联 `THEME_INIT_SCRIPT`（字符串形式的 IIFE），在 body 解析前读取 Cookie 并同步写 DOM。

### 3.2 组件库（web）

- 通过 shadcn/ui 生成 `components/ui/*`（button、dialog、popover、select、tabs、tooltip、sonner 等），配合 Radix 底层组件。
- 业务组件位于 `components/*`（auth、editor、images、journal、layout、markdown、post、search、settings、share、social、theme）。
- 编辑器相关样式集中在 `components/editor/editor.css`。

### 3.3 管理后台样式（admin）

- 纯手写 CSS，无框架依赖。`:root` 中定义 `--bg`、`--panel`、`--border`、`--text`、`--primary`、`--danger`、`--success`、`--warning`、`--radius`、侧边栏变量。
- 组件类：`.field`、`.btn` / `.btn-secondary` / `.btn-danger` / `.btn-sm`、`.card`、`.toolbar`、`.table`、`.badge-*`、`.alert-*`、`.modal-mask` / `.modal` / `.modal-header` / `.modal-body` / `.modal-footer`、`.pager`。
- 表单聚焦态使用 `outline: 2px solid color-mix(in srgb, var(--primary) 30%, transparent)`。

### 3.4 响应式策略

- web 端主要依赖 Tailwind 工具类（如 `max-w-page`、`md:`、`lg:` 等断点），并通过 `--container-page: 86rem` 统一全站内容容器宽度。
- admin 端未使用响应式框架，布局由 flexbox + 固定尺寸构成。

## 4. 约定与约束

- **Token 完整性约束**：`globals.css` 中每个 `html[data-theme="..."]` 块必须定义全量 token，否则颜色会回退到兜底 `html` 块的 mint light（见第 70–73 行注释）。
- **`inline` 必要性**：`@theme inline` 不可省略，否则 `[data-theme]` 上的覆盖失效（见第 11–12 行注释）。
- **主题切换三要素**：`applyTheme()` 必须同时修改 `data-theme`、`.dark` 类、`colorScheme`，否则输入框/滚动条不跟随（见 `lib/theme.ts` 第 98–101 行注释）。
- **过渡抑制**：切换主题时给 `body` 添加 `theme-switching` 类，配合 `@layer base` 中的 `body.theme-switching * { transition: none !important; }` 抑制整页过渡（`lib/theme.ts` 第 87–96 行）。
- **降低透明度偏好**：多处使用 `@media (prefers-reduced-transparency: reduce)` 关闭毛玻璃效果（`body::after`、`.glass-panel`、`.toc-panel`、`.glass-bar`、浮层内容）。
- **sRGB 混色约定**：半透明背景一律使用 `color-mix(in srgb, ..., transparent)`，注释强调不能在 oklch 中与 transparent 混色（见第 723–725 行注释）。
- **字体与排版**：`body` 使用 `line-break: strict`、`text-spacing-trim: space-all`、`font-kerning: normal` 优化中文排版；标题使用 `text-wrap: balance`。
- **滚动条统一口径**：全局 `::-webkit-scrollbar` 设为 10px，thumb 圆角 999px，Firefox 走 `-moz-appearance: none` + `scrollbar-width: thin`（见第 564–598 行注释）。
- **管理后台禁用 UI 框架**：`base.css` 首行注释明确「自写轻量 CSS，不引入 UI 框架」。
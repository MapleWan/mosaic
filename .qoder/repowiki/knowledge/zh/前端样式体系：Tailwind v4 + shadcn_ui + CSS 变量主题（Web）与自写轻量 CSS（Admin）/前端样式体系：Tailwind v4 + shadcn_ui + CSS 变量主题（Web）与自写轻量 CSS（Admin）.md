---
kind: frontend_style
name: 前端样式体系：Tailwind v4 + shadcn/ui + CSS 变量主题（Web）与自写轻量 CSS（Admin）
category: frontend_style
scope:
    - '**'
source_files:
    - apps/web/app/globals.css
    - apps/web/postcss.config.mjs
    - apps/web/components.json
    - apps/web/package.json
    - apps/web/components/theme/theme-provider.tsx
    - apps/web/components/editor/editor.css
    - apps/admin/src/styles/base.css
---

## 1. 整体方案

仓库包含两个前端应用，各自采用不同的样式策略：

- **`apps/web`（Next.js 主站）**：基于 Tailwind CSS v4（`@tailwindcss/postcss` + `tailwindcss: 4.3.5`），通过 `shadcn/ui`（Radix Nova 风格）提供基础原子组件，所有颜色/圆角/字体等设计令牌以 CSS 自定义属性（CSS Variables）集中声明在 `app/globals.css`，并通过 `html[data-theme]` + `.dark` class 实现多主题切换。排版使用 `@tailwindcss/typography` 的 `.prose-maple` 覆盖。
- **`apps/admin`（Vue3 管理后台）**：**不引入任何 UI 框架**，仅用一份手写 CSS `src/styles/base.css`，通过 `:root` 中的 CSS 变量定义色板、圆角、间距，配合 BEM 风格的类名（`.btn`、`.card`、`.table`、`.badge-*`、`.alert-*`）组织样式。

## 2. 关键文件

| 文件 | 作用 |
| --- | --- |
| `apps/web/app/globals.css` | Tailwind v4 入口，`@import tailwindcss / tw-animate-css / shadcn/tailwind.css`，定义 `@theme inline` 命名空间映射、六套同构 token 块（mint/kraft/violet × light/dark）、`@layer base/components/utilities` 三层结构、玻璃拟态与 prose 覆盖 |
| `apps/web/postcss.config.mjs` | 仅启用 `@tailwindcss/postcss` |
| `apps/web/components.json` | shadcn/ui 配置：`style: "radix-nova"`、`baseColor: "stone"`、`cssVariables: true`、`aliases.ui -> @/components/ui` |
| `apps/web/package.json` | 依赖 `tailwindcss 4.3.5`、`@tailwindcss/postcss`、`@tailwindcss/typography`、`tw-animate-css`、`class-variance-authority`、`clsx`、`tailwind-merge`、`radix-ui`、`lucide-react`、`sonner`、`cmdk` |
| `apps/web/components/theme/theme-provider.tsx` | 主题上下文：通过 `MutationObserver` 订阅 `<html>` 的 `data-theme` / `class`，Cookie 持久化 `mode`（light/dark/system）与 `palette`（mint/kraft/violet） |
| `apps/web/components/editor/editor.css` | Milkdown ProseMirror 运行态样式，全部引用 globals.css 的 CSS 变量，不写死色值 |
| `apps/admin/src/styles/base.css` | 管理后台自写轻量 CSS，`:root` 变量 + 组件类 |

## 3. 架构与约定

### 3.1 Web 端主题系统

- **令牌层**：`globals.css` 中 `@theme inline { ... }` 将 CSS 变量映射为 Tailwind 命名空间（`--color-*`、`--radius-*`、`--font-*`、`--container-page` 等），注释强调必须 `inline`，否则 `[data-theme]` 上的覆盖会失效。
- **主题块**：按顺序定义 `html`（兜底 mint light）→ `html[data-theme="mint"]` → `html[data-theme="mint"].dark` → `html[data-theme="kraft"]` → `html[data-theme="kraft"].dark` → `html[data-theme="violet"]` → `html[data-theme="violet"].dark`。注释明确要求“每块必须定义全量 token，漏一个就会掉回 mint light”。
- **暗色变体**：通过 `@custom-variant dark (&:where(.dark, .dark *));` 在 import 之后声明，同时覆盖 `.dark` 自身与后代。
- **字体族**：`--font-body` / `--font-title` / `--font-code` 三组，mint/violet 用无衬线（含 PingFang SC、Noto Sans SC），kraft 用衬线（Songti SC、Noto Serif SC、SimSun）。
- **层级划分**：`@layer base`（全局 reset、字体、过渡、focus-visible）→ `@layer components`（`.glass-panel`、`.glass-bar`、`.bar-pill`、`.glass-title`）→ `@layer utilities`（皮肤微调、`.prose-maple`）。注释说明 `.prose-maple` 必须放在 utilities 层，否则会因源码顺序被 typography 插件默认灰阶覆盖。
- **氛围层**：`body::before` 渲染 `--page-glow` 径向渐变辉光，`body::after` 渲染 SVG 噪点纹理（`mix-blend-mode: multiply`，暗色下改为 `screen`），受 `prefers-reduced-transparency` 控制。
- **玻璃拟态**：`.glass-panel` 在 `@supports (backdrop-filter)` 下启用 `blur()` + `saturate()`，并针对 `prefers-reduced-transparency` 回退到实色底色；`.glass-bar` 用于通栏顶栏，`.glass-bar-inline` 用于页面内分段控件，`.bar-pill` 统一胶囊尺寸与激活态。
- **皮肤层**：`@layer utilities` 中以 `html[data-theme="mint"] [data-slot="card"]` 等形式覆盖 shadcn 组件默认圆角/阴影，注释指出“不改 shadcn 组件默认”，且刻意避免 `!important`。
- **文章正文**：`.prose-maple` 重设 `--tw-prose-*` 系列变量，统一链接、引用块、代码、表格边框等，标题锚点 `.anchor` 悬停显示。

### 3.2 主题运行时

- `lib/theme.ts` 导出 `DEFAULT_PALETTE`、`DEFAULT_MODE`、`applyTheme`、`systemMode`、`readCookie`、`writeCookie` 等。
- `components/theme/theme-provider.tsx` 使用 `useSyncExternalStore` + `MutationObserver` 监听 DOM 变化，Cookie 键为 `MODE_COOKIE` / `PALETTE_COOKIE`，支持 `system` 模式跟随 `prefers-color-scheme`。

### 3.3 Admin 端样式

- 纯手写 CSS，无构建时预处理（无 PostCSS/Tailwind 配置）。
- `:root` 变量：`--bg`、`--panel`、`--border`、`--text`、`--text-muted`、`--primary`、`--danger`、`--success`、`--warning`、`--radius`、`--sidebar-bg`、`--sidebar-text`、`--sidebar-active`。
- 组件类：`.field`、`.btn` / `.btn-secondary` / `.btn-danger` / `.btn-sm`、`.card`、`.toolbar`、`.table`、`.badge-neutral/success/warning/danger`、`.alert-error/success`、`.pager`。
- 表单元素直接复用 `var(--*)`，聚焦态使用 `color-mix(in srgb, var(--primary) 30%, transparent)` 生成描边。

### 3.4 编辑器样式

- `components/editor/editor.css` 专门处理 ProseMirror 运行态（光标、选中、图片、代码块、表格滚动、上传占位、拖拽指示器），全部引用 globals.css 的 CSS 变量，不重复排印。
- 预览容器复用 `.prose-maple`，图片/表格行为与阅读页一致。

## 4. 约定与约束

- **颜色/圆角/字体必须走 CSS 变量**：editor.css 注释明确“颜色 / 圆角 / 动效全部走 globals.css 的四态 token，不写死色值”；admin 端同样以 `:root` 变量为中心。
- **主题块必须完整**：globals.css 注释要求每个 `html[data-theme="..."]` 块必须定义全量 token，否则回退到 mint light。
- **暗色变体必须在 import 之后声明**：`@custom-variant dark` 位于 `@import` 语句之后。
- **`.prose-maple` 必须放在 `@layer utilities`**：注释说明 typography 插件在 components 层输出，若同层会被默认灰阶覆盖。
- **shadcn 组件只通过 `html[data-theme]` 作用域覆盖**：utilities 层以 `html[data-theme="mint"] [data-slot="card"]` 形式限定范围，避免污染全局。
- **无障碍回退**：`prefers-reduced-transparency` 关闭噪点与 backdrop-filter；`prefers-reduced-motion` 降低上传动画速度。
- **Admin 端不使用 UI 框架**：`base.css` 顶部注释写明“自写轻量 CSS，不引入 UI 框架”。
- **shadcn/ui 配置**：`components.json` 指定 `style: "radix-nova"`、`baseColor: "stone"`、`cssVariables: true`、`aliases.ui -> @/components/ui`，组件实际存放在 `components/ui/`。
- **图标库**：`components.json` 指定 `iconLibrary: "lucide"`，依赖 `lucide-react`。
- **响应式**：未使用媒体查询断点工具类，主要依赖 Tailwind 默认断点与 `max-w-page`（86rem）作为全站统一内容容器宽度。
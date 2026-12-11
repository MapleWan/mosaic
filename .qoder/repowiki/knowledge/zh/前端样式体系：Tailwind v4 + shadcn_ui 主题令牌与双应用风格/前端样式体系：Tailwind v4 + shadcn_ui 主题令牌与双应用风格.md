---
kind: frontend_style
name: 前端样式体系：Tailwind v4 + shadcn/ui 主题令牌与双应用风格
category: frontend_style
scope:
    - '**'
source_files:
    - apps/web/app/globals.css
    - apps/web/postcss.config.mjs
    - apps/web/components.json
    - apps/web/package.json
    - apps/web/components/theme/theme-provider.tsx
    - apps/web/lib/theme.ts
    - apps/admin/src/styles/base.css
    - apps/admin/package.json
---

## 1. 总体方案

本仓库包含两个独立的前端应用，各自采用不同的样式体系：

- **`apps/web`（Next.js 博客前台）**：基于 Tailwind CSS v4 (`@tailwindcss/postcss`) + shadcn/ui (Radix Nova 风格) + CSS 自定义属性令牌，通过 `data-theme` 实现多配色/明暗主题。
- **`apps/admin`（Vue 管理后台）**：纯手写轻量 CSS，不引入 UI 框架，仅用 CSS 变量定义一套扁平色板。

两者均无 SCSS/Less，也没有独立的 design token 文件——token 直接写在 CSS 中。

## 2. 关键文件

- `apps/web/package.json`：声明 `tailwindcss@4.3.5`、`@tailwindcss/postcss`、`@tailwindcss/typography`、`tw-animate-css`、`shadcn`、`radix-ui`、`lucide-react`、`class-variance-authority`、`clsx`、`tailwind-merge`。
- `apps/web/postcss.config.mjs`：仅启用 `@tailwindcss/postcss`。
- `apps/web/components.json`：shadcn 配置，`style: "radix-nova"`、`baseColor: "stone"`、`cssVariables: true`、`tsx: true`、`rsc: true`、`iconLibrary: "lucide"`，别名 `components/@/components`、`ui/@/components/ui`、`utils/@/lib/utils`。
- `apps/web/app/globals.css`：全局样式入口，约 1700 行，是主题令牌与皮肤层的核心。
- `apps/web/components/theme/theme-provider.tsx`：React 主题上下文，通过 `MutationObserver` 监听 `<html>` 的 `data-theme` / `class`，Cookie 持久化 `mode` 与 `palette`。
- `apps/web/lib/theme.ts`：主题常量、cookie 读写、`applyTheme`、`systemMode` 等工具（被 theme-provider 引用）。
- `apps/admin/src/styles/base.css`：管理后台全部样式（~329 行），含按钮、表单、表格、弹窗、分页等基础类。
- `apps/admin/package.json`：仅依赖 Vue/Vite，无 CSS 框架。

## 3. 架构与约定

### 3.1 Web 应用：令牌 → Tailwind → 皮肤三层结构

`globals.css` 按注释分为 6 个区块：

1. **Token → Tailwind 命名空间映射**（`@theme inline`）：把 CSS 变量 `--background`、`--primary`、`--radius-*`、`--font-sans` 等映射为 Tailwind 可用的 `bg-background`、`text-primary`、`rounded-lg`、`font-sans`。注释强调必须使用 `inline`，否则 `[data-theme]` 上的覆盖会失效。
2. **六套同构 token 块**：顺序为 `mint light` → `mint dark` → `kraft light` → `kraft dark` → `violet light` → `violet dark`。每块都完整定义 `--background`、`--foreground`、`--card`、`--primary`、`--chart-1..5`、`--sidebar-*`、`--radius`、字体族、`--glass-bg`、`--page-glow`、`--noise-opacity` 等。注释写明「每块必须定义全量 token，漏一个就会掉回 mint light」。
3. **基础层**（`@layer base`）：滚动条统一口径（WebKit 伪元素 + `-moz-appearance`）、`html`/`body` 字体与行高、标题字族、中文标点断行、`focus-visible` 描边、统一过渡时长（`--motion-standard` + `--ease-maple`）、切换主题时抑制整页过渡（`.theme-switching`）。
4. **氛围层**：`body::before` 渲染 `--page-glow` 径向渐变辉光；`body::after` 内嵌 SVG 噪点纹理，`mix-blend-mode` 在亮/暗模式分别取 `multiply` / `screen`，并尊重 `prefers-reduced-transparency`。
5. **玻璃拟态组件**（`@layer components`）：`.glass-panel`、`.glass-panel-soft`、`.editor-surface`、`.toc-panel`、`.glass-bar`、`.glass-bar-inline`、`.bar-pill`、`.glass-title`。半透明一律使用 `color-mix(in srgb, ..., transparent)`，注释解释为何不能在 oklch 空间混入 `transparent`。所有毛玻璃效果都用 `@supports (backdrop-filter: blur(1px))` 包裹，并在 `prefers-reduced-transparency` 下回退到不透明底色。
6. **皮肤层微调**（`@layer utilities`）：按 `html[data-theme="..."]` 作用域覆盖 shadcn 组件默认（如 `[data-slot="card"]` 圆角、`[data-slot="button"]` 圆角、`[data-slot="badge"]` 字间距），注释说明这些规则要能压过组件默认但仍是 0,2,x 特异性而非 `!important`。

### 3.2 主题运行时

- 主题由 `<html data-theme="mint|kraft|violet">` 与 `.dark` class 共同决定。
- `theme-provider.tsx` 使用 `useSyncExternalStore` + `MutationObserver` 订阅 DOM 变化，使任何地方直接改 DOM 也能让 React 同步。
- `mode`（`light | dark | system`）与 `palette`（`mint | kraft | violet`）分开存储于 Cookie（`MODE_COOKIE` / `PALETTE_COOKIE`），`mode=system` 时通过 `matchMedia("prefers-color-scheme: dark")` 跟随系统。
- 首帧脚本已写入一次 DOM，Provider 只做增量同步，避免闪烁。

### 3.3 Admin 应用：手写 CSS 变量 + BEM 风格类名

`base.css` 以 `:root` 定义 `--bg`、`--panel`、`--border`、`--text`、`--primary`、`--danger`、`--success`、`--warning`、`--radius`、侧边栏变量等，随后定义 `.btn`、`.btn-secondary`、`.btn-danger`、`.btn-sm`、`.field`、`.card`、`.toolbar`、`.table`、`.badge-*`、`.alert-*`、`.modal-*`、`.pager` 等类。没有 CSS 框架，也没有响应式媒体查询，布局靠 Flexbox 与固定宽度。

### 3.4 共享契约

`packages/shared` 提供前后端共用的 TypeScript 类型与 Zod schema，但不包含样式代码。Web 与 Admin 都通过 `workspace:*` 引用它，保证 API 类型一致。

## 4. 约定与约束

- **Web 应用使用 Tailwind v4 原子类 + CSS 变量令牌**，颜色、圆角、字体、阴影、动效时长全部走 CSS 变量，再通过 `@theme inline` 暴露给 Tailwind。
- **主题切换通过 `data-theme` + `.dark` class**，不是 JS 动态注入 style 标签。
- **新增主题必须补齐全部 token**，否则回退到 mint light（见 `globals.css` 第 70–73 行注释）。
- **毛玻璃效果必须用 `@supports (backdrop-filter: blur(1px))` 包裹**，并在 `prefers-reduced-transparency` 下回退到不透明底色（多处重复此模式）。
- **半透明颜色必须用 `color-mix(in srgb, ..., transparent)`**，禁止在 oklch 空间混入 `transparent`（见 `.editor-surface` 与 `.toc-panel` 注释）。
- **皮肤层覆盖 shadcn 组件时使用 `@layer utilities` 且保持 0,2,x 特异性**，不使用 `!important`（见第 897–899 行注释）。
- **Admin 应用不引入 UI 框架**，所有样式集中在 `src/styles/base.css`，类名采用小写短横线命名（`.btn`、`.card`、`.modal-body`）。
- **图标统一使用 lucide-react**（`components.json` 中 `iconLibrary: "lucide"`）。
- **动画库使用 `tw-animate-css`**（`postcss.config.mjs` 未显式引用，但在 `package.json` 中声明，配合 Tailwind v4 的 `@import "tw-animate-css"`）。
- **排版插件使用 `@tailwindcss/typography`**，用于 Markdown 内容区。
- **字号/圆角/阴影/动效等设计值集中定义在 CSS 变量中**，组件只引用变量，不硬编码像素值。

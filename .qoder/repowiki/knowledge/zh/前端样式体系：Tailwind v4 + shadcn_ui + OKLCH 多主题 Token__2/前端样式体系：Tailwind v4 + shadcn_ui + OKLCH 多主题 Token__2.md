---
kind: frontend_style
name: 前端样式体系：Tailwind v4 + shadcn/ui + OKLCH 多主题 Token
category: frontend_style
scope:
    - '**'
source_files:
    - apps/web/package.json
    - apps/web/postcss.config.mjs
    - apps/web/components.json
    - apps/web/app/globals.css
    - apps/web/lib/theme.ts
    - apps/web/components/theme/theme-provider.tsx
    - apps/admin/src/styles/base.css
---

## 1. 整体方案

仓库包含两个独立的前端应用，各自采用不同的样式策略：

- **`apps/web`（Next.js 16 站点）**：基于 Tailwind CSS v4 + `@tailwindcss/postcss` + `shadcn/ui`（Radix Nova 风格）+ Radix UI 组件库，通过 CSS 变量 + `data-theme` 实现三套色板 × 亮/暗双模式的主题系统。
- **`apps/admin`（Vue 3 管理后台）**：纯手写轻量 CSS，使用 `:root` CSS 变量定义设计令牌，不引入任何 UI 框架。

## 2. 关键文件与包

- `apps/web/package.json`：声明 `tailwindcss@4.3.5`、`@tailwindcss/postcss@4.3.5`、`@tailwindcss/typography@0.5.20`、`class-variance-authority`、`clsx`、`tailwind-merge`、`radix-ui`、`sonner`、`tw-animate-css`、`lucide-react` 等。
- `apps/web/postcss.config.mjs`：仅注册 `@tailwindcss/postcss` 插件。
- `apps/web/components.json`：shadcn 配置，`style: "radix-nova"`、`rsc: true`、`baseColor: "stone"`、`cssVariables: true`、`iconLibrary: "lucide"`，别名 `ui -> @/components/ui`。
- `apps/web/app/globals.css`：全部主题 token、皮肤层、玻璃拟态、文章正文（prose-maple）的集中定义。
- `apps/web/lib/theme.ts`：主题逻辑（`Palette = "mint" | "kraft" | "violet"`、`Mode = "light" | "dark" | "system"`），含 Cookie 读写、`applyTheme()`、首帧脚本 `THEME_INIT_SCRIPT`。
- `apps/web/components/theme/theme-provider.tsx`：React Context + `useSyncExternalStore` + `MutationObserver` 订阅 `<html>` 的 `data-theme` / `.dark` 变化。
- `apps/admin/src/styles/base.css`：管理后台全局样式，`--bg/--panel/--border/--text/--primary/--danger/--success/--warning` 等变量。

## 3. 架构与约定

### 3.1 Tailwind v4 + shadcn 组合

- 入口 `globals.css` 顶部按顺序 `@import "tailwindcss"` → `@import "tw-animate-css"` → `@import "shadcn/tailwind.css"` → `@plugin "@tailwindcss/typography"`。
- 使用 Tailwind v4 的 `@theme inline { ... }` 把 CSS 变量映射到 Tailwind 命名空间（`--color-*`、`--radius-*`、字体族），注释强调必须 inline 否则 `[data-theme]` 覆盖失效。
- 自定义 `@custom-variant dark (&:where(.dark, .dark *));` 以支持 `.dark` 变体。
- 通过 `@layer base / components / utilities` 分层组织样式；`.prose-maple` 放在 `utilities` 层以压过 typography 插件在 `components` 层的输出。

### 3.2 主题 Token 模型

- 所有颜色、圆角、字体、阴影、动效时长均以 CSS 自定义属性（`--background`、`--foreground`、`--primary`、`--chart-1..5`、`--sidebar-*`、`--glass-*`、`--page-glow`、`--noise-opacity`、`--motion-*`、`--ease-maple`）形式定义。
- 六套同构 token 块按源码顺序排列：`html`（兜底 mint light）→ `html[data-theme="mint"]` → `html[data-theme="mint"].dark` → `html[data-theme="kraft"]` → `html[data-theme="kraft"].dark` → `html[data-theme="violet"]` → `html[data-theme="violet"].dark`。注释明确“每块必须定义全量 token，漏一个就会掉回 mint light”。
- 颜色值统一使用 `oklch(...)` 色彩空间，保证感知均匀性。
- 字体族分 `--font-body` / `--font-title` / `--font-code`，kraft 主题使用衬线字体（`ui-serif`, `Songti SC`, `Noto Serif SC`, `SimSun`, Georgia）。中文排版启用 `line-break: strict`、`text-spacing-trim: space-all`、`font-kerning: normal`。

### 3.3 主题切换机制

- 运行时状态由 `lib/theme.ts` 提供：`applyTheme(palette, resolved)` 同时写入 `documentElement.dataset.theme`、`classList.toggle("dark")`、`style.colorScheme`，注释指出三者缺一不可，否则输入框/滚动条不跟随。
- 首帧防闪烁：`THEME_INIT_SCRIPT` 是内联字符串，在 body 解析前执行，直接读 Cookie 并写 DOM，避免 FOUC。
- 客户端 React 侧通过 `ThemeProvider` + `useSyncExternalStore` 订阅 DOM 变化，`mode` 单独存 Cookie（`maple_mode`），`palette` 存 Cookie（`maple_palette`），均为一年有效期、`SameSite=Lax`。
- 切换时给 `body` 加 `theme-switching` 类，配合 `@layer base` 中 `transition: none !important` 抑制整页过渡。

### 3.4 视觉特效

- 氛围层：`body::before` 渲染 `--page-glow` 径向渐变，`body::after` 用内联 SVG 噪点图 + `mix-blend-mode`（亮 mode 用 `multiply`，dark 用 `screen`），受 `prefers-reduced-transparency` 控制隐藏。
- 玻璃拟态：`.glass-panel` 默认以不透明底色保底，`@supports (backdrop-filter: blur(1px))` 升级，`prefers-reduced-transparency` 回退；`.glass-bar` 用于通栏顶栏，`.glass-bar-inline` 用于页面内分段控件，`.bar-pill` 为胶囊标签，`.glass-title` 为标题渐变光泽。
- 卡片交互：`.card-interactive` 在 hover 上微浮起 + 主题色落影，mint/violet/kraft 各有差异化阴影。

### 3.5 管理后台样式

- `apps/admin/src/styles/base.css` 自写轻量 CSS，无框架依赖。`:root` 定义 `--bg/--panel/--border/--text/--text-muted/--primary/--primary-hover/--danger/--danger-hover/--success/--warning/--radius/--sidebar-*`。
- 组件类名：`.field`、`.btn`（含 `.btn-secondary`、`.btn-danger`、`.btn-sm`）、`.card`、`.toolbar`、`.table`、`.badge`（含 `.badge-neutral/.badge-success/.badge-warning/.badge-danger`）、`.alert`（含 `.alert-error/.alert-success`）、`.muted`、`.empty`、`.pager`。
- 表单元素统一 `border: 1px solid var(--border)` + `border-radius: var(--radius)`，focus 态使用 `outline: 2px solid color-mix(in srgb, var(--primary) 30%, transparent)`。

## 4. 观察到的约定与约束

- **主题切换必须同步三处**：`data-theme`、`.dark` class、`colorScheme`（见 `lib/theme.ts` 注释）。
- **token 块完整性**：每个 `data-theme` 块必须定义全部 token，否则降级到 mint light（见 `globals.css` 注释）。
- **`@theme inline` 不可省略**：否则 `[data-theme]` 上的覆盖会失效（见 `globals.css` 注释）。
- **`.prose-maple` 必须放在 `utilities` 层**：因为 typography 插件在 `components` 层输出，同层会因源码顺序被覆盖（见 `globals.css` 注释）。
- **皮肤层写在 `utilities` 层**：需能压过 shadcn 组件默认（如 `rounded-full`），但保持 0,2,x 特异性而非 `!important`（见 `globals.css` 注释）。
- **Cookie 命名与有效期**：`maple_palette`、`maple_mode`，`Max-Age=365*24*60*60`，`Path=/; SameSite=Lax`（见 `lib/theme.ts`）。
- **管理后台不使用 UI 框架**：`base.css` 首行注释明确“自写轻量 CSS，不引入 UI 框架”。
- **响应式**：通过 Tailwind 断言（`@media (hover: hover) and (pointer: fine)`）与 `prefers-reduced-transparency` 做能力检测与可访问性回退。
- **动画时长统一**：`--motion-quick: 150ms`、`--motion-standard: 200ms`、`--motion-slow: 250ms`，缓动统一为 `--ease-maple: cubic-bezier(0.22, 1, 0.36, 1)`。
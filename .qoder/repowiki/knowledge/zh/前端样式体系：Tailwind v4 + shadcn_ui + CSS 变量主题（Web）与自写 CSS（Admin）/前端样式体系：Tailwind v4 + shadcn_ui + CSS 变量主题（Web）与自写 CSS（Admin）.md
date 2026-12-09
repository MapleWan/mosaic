---
kind: frontend_style
name: 前端样式体系：Tailwind v4 + shadcn/ui + CSS 变量主题（Web）与自写 CSS（Admin）
category: frontend_style
scope:
    - '**'
source_files:
    - apps/web/app/globals.css
    - apps/web/postcss.config.mjs
    - apps/web/components.json
    - apps/web/lib/theme.ts
    - apps/web/components/theme/theme-provider.tsx
    - apps/web/package.json
    - apps/admin/src/styles/base.css
    - apps/admin/package.json
---

## 1. 总体方案

仓库包含两个前端应用，各自采用不同的样式体系：

- **`apps/web`（Next.js 主站）**：基于 Tailwind CSS v4 (`tailwindcss@4.3.5`) + `@tailwindcss/postcss`，通过 `shadcn` CLI 生成的 Radix UI 组件库（`components/ui/*`），并以 CSS 自定义属性（CSS Variables）作为设计令牌层，实现三套色板 × 亮/暗模式的运行时主题切换。
- **`apps/admin`（Vue3 管理后台）**：纯手写轻量 CSS（`src/styles/base.css`），不使用任何 UI 框架或 CSS-in-JS 工具，仅用 `:root` 变量 + BEM 风格类名组织。

两者均无 SCSS/Less 预处理；`apps/web` 使用 PostCSS（`postcss.config.mjs`）加载 Tailwind v4 插件。

## 2. 关键文件

- `apps/web/package.json` — 声明 `tailwindcss`、`@tailwindcss/postcss`、`@tailwindcss/typography`、`tw-animate-css`、`shadcn`、`radix-ui`、`lucide-react`、`class-variance-authority`、`clsx`、`tailwind-merge`。
- `apps/web/postcss.config.mjs` — 仅启用 `@tailwindcss/postcss`。
- `apps/web/components.json` — shadcn 配置：`style: "radix-nova"`、`baseColor: "stone"`、`cssVariables: true`、`iconLibrary: "lucide"`、`rsc: true`、`tsx: true`，别名 `ui -> @/components/ui`、`utils -> @/lib/utils`。
- `apps/web/app/globals.css` — 全局样式入口，约 1600+ 行，承担 token 映射、主题块、基础层、氛围层、玻璃拟态、皮肤微调、prose 正文等全部样式。
- `apps/web/lib/theme.ts` — 主题逻辑：`Palette = "mint" | "kraft" | "violet"`、`Mode = "light" | "dark" | "system"`，Cookie 持久化（`maple_palette` / `maple_mode`），`applyTheme()` 写入 `data-theme` + `.dark` + `colorScheme`。
- `apps/web/components/theme/theme-provider.tsx` — React Context + `useSyncExternalStore` + `MutationObserver` 订阅 `html` 的 `data-theme` / `class`，把 DOM 作为主题唯一事实来源。
- `apps/web/components/theme/theme-controls.tsx` — 用户切换主题的 UI 入口。
- `apps/admin/src/styles/base.css` — 管理后台全部样式（`:root` 变量 + `.btn` / `.card` / `.table` / `.modal-*` / `.badge-*` / `.alert` / `.pager` 等类）。
- `apps/admin/package.json` — 无 CSS 框架依赖，仅 Vue + Vite。

## 3. 架构与约定

### 3.1 Web：Token → Tailwind → 主题块的三层结构

`globals.css` 按注释分 7 个区块，顺序即优先级：

1. **Token → Tailwind 命名空间映射**（`@theme inline { ... }`）：把 CSS 变量（`--background`、`--primary`、`--chart-1..5`、`--radius-sm..4xl`、`--container-page` 等）映射为 Tailwind 可用的 `--color-*`、`--radius-*` 等，并定义字体族 `--font-body/title/code`。注释强调必须 `inline`，否则 `[data-theme]` 覆盖失效。
2. **六套同构 token 块**：`html`（兜底 mint light）、`html[data-theme="mint"]`、`html[data-theme="mint"].dark`、`html[data-theme="kraft"]`、`html[data-theme="kraft"].dark`、`html[data-theme="violet"]`、`html[data-theme="violet"].dark`。每个块完整定义全部 token（颜色、chart、radius、sidebar、font、glass、page-glow、noise-opacity）。注释写明「每块必须定义全量 token，漏一个就会掉回 mint light」——这是被实现强制约束的约定。
3. **基础层**（`@layer base`）：统一滚动条（WebKit + `-moz-appearance` 双路径）、`html/body` 默认、标题字体、中文断行（`line-break: strict; text-spacing-trim: space-all`）、选中高亮、统一过渡（`--motion-standard` + `--ease-maple`）、`:focus-visible` 环、以及 `body.theme-switching` 关闭整页过渡。
4. **氛围层**：`body::before` 背景辉光（`--page-glow`）、`body::after` SVG 噪点（`--noise-opacity`，暗色下 `mix-blend-mode: screen`），并尊重 `prefers-reduced-transparency`。
5. **玻璃拟态**（`@layer components`）：`.glass-panel` / `.glass-panel-soft` / `.editor-surface` / `.toc-panel` / `.glass-bar` / `.glass-bar-inline` / `.bar-pill` / `.glass-title`，全部在 `supports(backdrop-filter)` 下升级，`prefers-reduced-transparency` 回退到不透明底色。
6. **皮肤层微调**（`@layer utilities`）：按 `html[data-theme="mint|kraft|violet"]` 作用域覆盖 shadcn 组件默认（如 `[data-slot="card"]` 圆角、`[data-slot="button"]` 圆角、`.card-interactive` hover 上浮阴影），注释说明写在 utilities 层是为了压过组件默认且避免 `!important`。
7. **文章正文**（`.prose-maple`，`@layer utilities`）：重写 `--tw-prose-*` 变量，注释解释必须放在 utilities 层，否则会被 typography 插件的 components 层覆盖。

### 3.2 主题运行时机制

- `lib/theme.ts` 导出 `PALETTE_COOKIE = "maple_palette"`、`MODE_COOKIE = "maple_mode"`，Cookie 有效期一年、`SameSite=Lax`。
- `applyTheme(palette, resolved)` 同时设置 `documentElement.dataset.theme`、`classList.toggle('dark')`、`style.colorScheme`，注释指出三者缺一不可，否则输入框/滚动条不跟随。
- 首帧脚本 `THEME_INIT_SCRIPT` 以字符串形式内联到 HTML，在 body 解析前同步执行，避免闪烁。
- `ThemeProvider` 用 `useSyncExternalStore` + `MutationObserver` 监听 `html` 的 `data-theme` / `class`，使任何直接改 DOM 的地方都能让 React 同步。
- `mode === "system"` 时通过 `matchMedia("prefers-color-scheme: dark")` 监听系统变化。

### 3.3 Admin：自写 CSS 约定

`base.css` 顶部注释明确「管理后台基础样式：自写轻量 CSS，不引入 UI 框架」。约定包括：

- 所有变量集中在 `:root`（`--bg`、`--panel`、`--border`、`--text`、`--primary`、`--danger`、`--success`、`--warning`、`--radius`、侧边栏系列）。
- 组件类名采用小驼峰/BEM 混合：`.field`、`.btn` / `.btn-secondary` / `.btn-danger` / `.btn-sm`、`.card`、`.toolbar`、`.table`、`.badge-neutral/success/warning/danger`、`.alert-error/success`、`.muted`、`.empty`、`.modal-mask` / `.modal` / `.modal-header` / `.modal-body` / `.modal-footer` / `.modal-close`、`.pager`。
- 表单元素统一 `padding: 8px 10px; border: 1px solid var(--border); border-radius: var(--radius)`，focus 时用 `color-mix(in srgb, var(--primary) 30%, transparent)` 描边。
- 表格用 `border-collapse` + 底部边框分隔，表头用 `color-mix(in srgb, var(--bg) 60%, var(--panel))` 做浅灰底。
- 弹窗使用固定定位遮罩（`inset: 0; z-index: 50; background: rgba(17, 24, 39, 0.45)`）+ 居中 flex 布局。

### 3.4 响应式策略

- Web 端未使用媒体查询断点，而是依赖 Tailwind v4 的原子类（如 `max-w-page`、`max-w-[86rem]`）和容器宽度变量 `--container-page: 86rem`，注释说明「调宽窄只改这一行」。
- 仅两处使用媒体查询：`prefers-reduced-transparency`（禁用噪点/毛玻璃）和 `hover: hover and pointer: fine`（桌面悬停效果）。
- Admin 端无响应式处理，仅用 `max-width` 限制弹窗宽度。

## 4. 观察到的约定与约束

- **主题 token 必须成组补齐**：新增一个 theme 块时必须补齐全部 token（颜色、chart、radius、sidebar、font、glass、page-glow、noise-opacity），否则回退到 mint light（见 `globals.css` 第 70–73 行注释）。
- **`@theme inline` 不可省略**：注释说明否则 `[data-theme]` 上的覆盖失效（第 11–12 行）。
- **`applyTheme` 必须同时写三个位置**：`data-theme` + `.dark` + `colorScheme`，否则输入框/滚动条不跟随（`lib/theme.ts` 第 98–101 行注释）。
- **主题切换需抑制一帧过渡**：`suppressTransitionOnce()` 给 `body` 加 `theme-switching` 类，配合 `globals.css` 中 `body.theme-switching * { transition: none !important }`（第 661–667 行）。
- **Glass 效果必须 `supports(backdrop-filter)` 包裹**：所有毛玻璃类都在 `@supports` 内升级，并在 `prefers-reduced-transparency` 下回退到不透明底色（第 732–751 行）。
- **半透明一律在 sRGB 空间混**：多处注释强调 `color-mix(in srgb, ..., transparent)`，不能在 oklch 里跟 transparent 混（会改变色相）。
- **shadcn 组件默认不被修改**：皮肤微调写在 `@layer utilities` 且用 `html[data-theme]` 作用域，避免影响组件默认（第 897–900 行注释）。
- **Admin 不使用 UI 框架**：`base.css` 顶部注释明确，所有样式手写（第 1 行）。
- **Admin 变量集中声明**：所有设计变量集中在 `:root`，组件类引用 `var(--*)`，无嵌套 SCSS。

## 5. 适用性判断

本仓库存在两套前端样式体系（Web 的 Tailwind + shadcn + CSS 变量主题，Admin 的手写 CSS），因此 `frontend_style` 类别适用。证据充分（多个配置文件、完整的 globals.css、主题运行时模块、admin 基础样式），置信度为 high。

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
    - apps/web/package.json
    - apps/admin/src/styles/base.css
---

## 1. 使用的系统/方案

仓库包含两个独立的前端应用，各自采用不同的样式体系：

- **`apps/web`（Next.js 主站）**：基于 Tailwind CSS v4 (`tailwindcss@4.3.5`) + `@tailwindcss/postcss`，通过 shadcn/ui (`shadcn@^4.23.1`) 的 Radix Nova 风格组件集构建 UI 层；图标使用 `lucide-react`，动画使用 `tw-animate-css`，排版插件为 `@tailwindcss/typography`。CSS 入口为 `app/globals.css`，PostCSS 配置仅注册 `@tailwindcss/postcss`。
- **`apps/admin`（Vue3 管理后台）**：纯手写轻量 CSS，不引入任何 UI 框架或 CSS 框架，所有样式集中在 `src/styles/base.css`，配合 Vue SFC 内联样式。

## 2. 关键文件

- `apps/web/app/globals.css` — 全局主题 token、Tailwind `@theme inline` 映射、六套同构皮肤块、基础层/氛围层/玻璃拟态/皮肤微调
- `apps/web/components.json` — shadcn/ui 配置（`style: "radix-nova"`、`baseColor: "stone"`、`cssVariables: true`、`iconLibrary: "lucide"`）
- `apps/web/postcss.config.mjs` — PostCSS 插件声明
- `apps/web/lib/theme.ts` — 主题双维度模型（色板 × 模式）、Cookie 读写、`applyTheme` DOM 落盘逻辑、首帧内联脚本源码
- `apps/web/components/theme/theme-provider.tsx` — React Context + MutationObserver 同步 DOM 主题状态
- `apps/web/components/theme/theme-controls.tsx` — 用户切换色板/亮暗的入口
- `apps/admin/src/styles/base.css` — 管理后台全部样式（CSS 变量 + BEM 风格类名）

## 3. 架构与约定

### 3.1 Tailwind v4 + CSS 变量 Token 体系

`globals.css` 通过 `@theme inline` 把 CSS 自定义属性映射到 Tailwind 命名空间（`--color-*`、`--radius-*`、`--font-*`、`--container-page` 等），从而让 `bg-background`、`text-primary`、`rounded-xl` 等 utility 直接消费 CSS 变量。Token 定义在 `html` 与 `html[data-theme="..."]` 选择器上，按顺序覆盖：兜底 → mint light → mint dark → kraft light → kraft dark → violet light → violet dark。

颜色统一使用 `oklch()` 表达，保证感知均匀性；字体族以 `--font-body` / `--font-title` / `--font-code` 三组变量提供，中文回退链包含 `PingFang SC`、`Hiragino Sans GB`、`Microsoft YaHei`、`Noto Sans SC`。

### 3.2 六套同构皮肤（Palette × Mode）

主题由两个正交维度组成：
- **色板**：`mint`（薄荷晨雾，无衬线，大圆角）、`kraft`（牛皮纸笺，衬线，小圆角）、`violet`（紫藤暮光，无衬线，玻璃质感）
- **模式**：`light` / `dark` / `system`

`lib/theme.ts` 导出类型 `Palette = "mint" | "kraft" | "violet"`、`Mode = "light" | "dark" | "system"`，并通过 Cookie `maple_palette` / `maple_mode` 持久化（`Max-Age=60*60*24*365; SameSite=Lax`）。`applyTheme` 同时写入 `data-theme`、`.dark` class 和 `colorScheme`，注释指出三者缺一不可，否则输入框/滚动条不跟随。

### 3.3 首帧防闪烁策略

`lib/theme.ts` 导出 `THEME_INIT_SCRIPT` 字符串，作为内联脚本在 `<body>` 解析前执行，从 Cookie 读取并同步写 DOM，避免 SSR/CSR 水合期间出现白屏闪烁。客户端 `ThemeProvider` 用 `useSyncExternalStore` + `MutationObserver` 订阅 `documentElement` 的 `data-theme` 与 `class` 变化，使任何直接改 DOM 的操作也能被 React 感知。

### 3.4 玻璃拟态与氛围层

`globals.css` 中定义了 `.glass-panel`、`.glass-panel-soft`、`.editor-surface`、`.toc-panel`、`.glass-bar`、`.glass-bar-inline`、`.bar-pill`、`.glass-title` 等语义类，配合 `--glass-bg`、`--glass-border`、`--glass-shadow`、`--glass-blur`、`--glass-saturate` 等 token。通过 `@supports (backdrop-filter: blur(1px))` 做能力检测降级，并通过 `prefers-reduced-transparency` 媒体查询关闭透明效果。

页面背景氛围由 `body::before`（`--page-glow` 径向渐变）与 `body::after`（SVG 噪点纹理，`mix-blend-mode: multiply`，暗色下改为 `screen`）实现，噪点透明度由 `--noise-opacity` 控制。

### 3.5 组件库组织

shadcn/ui 组件位于 `components/ui/`（button、card、dialog、tabs、select、popover、tooltip 等约 22 个），通过 `cn()` + `class-variance-authority` 组合 className。业务组件按功能域分目录：`agents/`、`auth/`、`brand/`、`editor/`、`images/`、`journal/`、`layout/`、`markdown/`、`post/`、`search/`、`settings/`、`share/`、`social/`、`theme/`。

编辑器相关样式单独放在 `components/editor/editor.css`。

### 3.6 管理后台样式约定

`apps/admin/src/styles/base.css` 顶部注释明确“自写轻量 CSS，不引入 UI 框架”，使用 `:root` 中的 `--bg`、`--panel`、`--border`、`--primary`、`--danger`、`--success`、`--warning`、`--radius`、`--sidebar-*` 等变量，以及 `.btn`、`.btn-secondary`、`.btn-danger`、`.btn-sm`、`.card`、`.toolbar`、`.table`、`.badge-*`、`.alert-*`、`.modal-*`、`.pager` 等类名，表单字段统一用 `.field` + `label` 结构。

## 4. 观察到的约定与约束

- **颜色必须走 CSS 变量**：`globals.css` 中 `@theme inline` 将 `--color-*` 映射到 Tailwind 命名空间，注释强调 inline 不可省略，否则 `[data-theme]` 上的覆盖失效（如 `bg-background/80` 会坏）。
- **皮肤块必须全量定义**：注释写明“每块必须定义全量 token，漏一个就会掉回 mint light”，即每个 `html[data-theme="..."]` 块需完整覆盖 background/foreground/card/popover/primary/secondary/muted/accent/destructive/border/input/ring/link/chart-*/sidebar-*/radius/font-* 等全部变量。
- **暗色变体必须在 import 之后声明**：`@custom-variant dark (&:where(.dark, .dark *));` 后紧跟皮肤块，且暗色选择器形如 `html[data-theme="mint"].dark`。
- **半透明必须用 srgb 混色**：多处注释强调“半透明一律在 srgb 空间跟 transparent 混：sRGB 预乘只降 alpha、不改色相”，禁止在 oklch 里跟 transparent 混。
- **主题切换时抑制整页过渡**：`body.theme-switching` 及其后代 `transition: none !important`，由 `suppressTransitionOnce()` 在一帧内添加/移除。
- **`colorScheme` 必须同步设置**：`applyTheme` 注释说明 `data-theme` + `.dark` + `colorScheme` 三个位置必须同时改，否则输入框/滚动条不跟随。
- **响应式策略**：未使用断点媒体查询做布局响应，而是依赖 Tailwind 默认断点与容器宽度变量 `--container-page: 86rem`（注释称“调宽窄只改这一行”）。
- **无障碍降级**：`prefers-reduced-motion` 下 `.agent-entry-in` 动画禁用；`prefers-reduced-transparency` 下玻璃拟态降级为实色卡片。
- **滚动条口径统一**：全局 `::-webkit-scrollbar` 与 `@supports (-moz-appearance: none)` 分支分别处理 WebKit 与 Firefox，注释解释了为何不能在全局直接写 `scrollbar-width`。
- **管理后台不使用 UI 框架**：`base.css` 首行注释为约束性说明，该应用的所有样式均手工编写。

## 5. 适用性判断

本仓库存在完整的前端样式体系（Tailwind v4 + shadcn/ui + OKLCH 主题 Token + 两套应用的样式组织），因此 `frontend_style` 类别适用，置信度为 high。

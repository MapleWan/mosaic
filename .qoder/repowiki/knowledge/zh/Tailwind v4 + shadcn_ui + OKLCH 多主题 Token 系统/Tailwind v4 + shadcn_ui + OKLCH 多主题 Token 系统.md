---
kind: frontend_style
name: Tailwind v4 + shadcn/ui + OKLCH 多主题 Token 系统
category: frontend_style
scope:
    - '**'
source_files:
    - apps/web/app/globals.css
    - apps/web/postcss.config.mjs
    - apps/web/components.json
    - apps/web/lib/theme.ts
    - apps/web/components/theme/theme-provider.tsx
    - apps/web/components/theme/theme-controls.tsx
    - apps/web/package.json
---

## 1. 样式体系总览

Web 前端（`apps/web`）采用 **Tailwind CSS v4**（`tailwindcss@4.3.5` + `@tailwindcss/postcss`）作为原子化样式引擎，通过 `postcss.config.mjs` 仅注册 Tailwind PostCSS 插件；不使用传统的 `tailwind.config.ts`，而是把全部设计令牌（design tokens）集中在 `app/globals.css` 中，借助 Tailwind v4 的 `@theme inline`、`@custom-variant`、`@layer` 语法组织。

组件层基于 **shadcn/ui**（`components.json` 中 `style: "radix-nova"`、`baseColor: "stone"`、`cssVariables: true`），由 `shadcn` CLI 生成到 `components/ui/`，并通过 `class-variance-authority` + `clsx` + `tailwind-merge` 组合类名。图标统一使用 **lucide-react**。

动画与过渡来自 `tw-animate-css`，排版增强使用 `@tailwindcss/typography`（`.prose-maple` 覆盖默认 `.prose`）。

## 2. 关键文件

- `apps/web/app/globals.css`：唯一的全局样式入口，包含 Tailwind 导入、`@theme inline` token 映射、六套主题 token 块、基础层、氛围层、玻璃拟态组件层、皮肤层微调、文章正文（prose）覆盖。
- `apps/web/components.json`：shadcn/ui 配置（Radix Nova 风格、CSS 变量、别名 `@/components/ui` → `@/lib/utils`）。
- `apps/web/postcss.config.mjs`：仅启用 `@tailwindcss/postcss`。
- `apps/web/lib/theme.ts`：主题纯函数库（Palette × Mode 双维度、Cookie 读写、`applyTheme`、首帧脚本 `THEME_INIT_SCRIPT`）。
- `apps/web/components/theme/theme-provider.tsx`：React Context + `useSyncExternalStore` + `MutationObserver` 订阅 DOM `data-theme` / `.dark` 变化。
- `apps/web/components/theme/theme-controls.tsx`：配色下拉 + 明暗模式按钮 UI。
- `apps/admin/src/styles/base.css`：Vue 管理后台的独立基础样式（与 Web 端分离）。

## 3. 架构与设计约定

### 3.1 主题模型：Palette × Mode

主题由两个正交维度组成：
- **Palette（色板）**：`mint`（薄荷晨雾）、`kraft`（牛皮纸笺）、`violet`（紫藤暮光），对应 `html[data-theme="..."]` 选择器。
- **Mode（模式）**：`light` | `dark` | `system`，通过 `html.dark` 类名 + `color-scheme` 控制亮暗。

三种 Palette 各自提供 light/dark 两套完整 token，共 6 套同构 token 块（`html` 兜底 → `mint` → `mint.dark` → `kraft` → `kraft.dark` → `violet` → `violet.dark`），顺序即优先级，注释明确要求「每块必须定义全量 token，漏一个就会掉回 mint light」。

所有颜色、圆角、字体、图表色、侧边栏色、玻璃参数等均以 CSS 自定义属性（`--background`、`--primary`、`--radius`、`--font-body`、`--chart-1`…）声明，再通过 `@theme inline { --color-*: var(--*); }` 暴露给 Tailwind 命名空间，使 `bg-primary`、`text-muted-foreground`、`rounded-lg` 等原子类可直接消费。

### 3.2 Token 分层结构（`globals.css` 内）

| 章节 | 作用 |
| --- | --- |
| 1. Token → Tailwind 命名空间映射 | `@theme inline` 把 CSS 变量桥接到 Tailwind 语义类 |
| 2. 六套同构 token 块 | 按 `html` → `mint` → `mint.dark` → `kraft` → `kraft.dark` → `violet` → `violet.dark` 顺序覆盖 |
| 3. 基础层 (`@layer base`) | 全局滚动条、`html`/`body`、标题、选中态、统一 transition、`:focus-visible`、`body.theme-switching` 抑制过渡 |
| 4. 氛围层 | `body::before` 页面辉光（`--page-glow`）、`body::after` SVG 噪点（`--noise-opacity`），暗色下 `mix-blend-mode: screen` |
| 5. 组件层 (`@layer components`) | `.glass-panel`、`.toc-panel`、`.editor-surface`、`.glass-bar`、`.bar-pill`、`.glass-title` 等语义化组件类 |
| 6. 皮肤层微调 (`@layer utilities`) | 按 `html[data-theme]` 作用域覆盖 shadcn `[data-slot=card/button/badge]` 的圆角/阴影/字距，不改动 shadcn 源码 |
| 7. 文章正文 (`.prose-maple`) | 在 `utilities` 层重定义 `--tw-prose-*`，避免被 typography 插件默认灰阶覆盖 |

### 3.3 运行时主题切换

- 首帧：`lib/theme.ts` 导出 `THEME_INIT_SCRIPT` 字符串，在 `app/layout.tsx` 中以 `<script>` 内联执行（必须在 body 解析前），读取 Cookie 后同步写入 `documentElement.dataset.theme`、`.dark`、`colorScheme`。
- 客户端：`ThemeProvider` 用 `useSyncExternalStore` + `MutationObserver` 监听 DOM 变化，保证任何地方直接改 DOM 都能让 React 同步；`mode = system` 时监听 `prefers-color-scheme` 媒体查询。
- 持久化：`maple_palette` / `maple_mode` 两个 Cookie（`Max-Age=365天`、`Path=/`、`SameSite=Lax`）。
- 切换防闪烁：`suppressTransitionOnce()` 给 `body` 加 `theme-switching` 类，配合 `globals.css` 中 `body.theme-switching, body.theme-switching * { transition: none !important; }` 关闭整页过渡。

### 3.4 玻璃拟态与可访问性回退

玻璃效果通过 `@supports (backdrop-filter: blur(1px))` 渐进增强，默认给出实色 `var(--card)` 保底；`@media (prefers-reduced-transparency: reduce)` 下关闭 `backdrop-filter` 并改用 `box-shadow: 0 1px 0 0 var(--border)` 单像素描边。`.editor-surface` 与 `.toc-panel` 均遵循同一模式。

## 4. 观察到的约定与约束

- **Token 完整性约束**：`globals.css` 注释明确说明六套 token 块的顺序即优先级，且每块必须定义全量 token，否则回落到 mint light。（来源：`apps/web/app/globals.css` 第 69–73 行注释）
- **`@theme inline` 不可省略**：注释说明若省略会导致 `[data-theme]` 上的覆盖失效、`bg-background/80` 等半透明用法异常。（来源：`apps/web/app/globals.css` 第 10–12 行注释）
- **`.prose-maple` 必须放在 `utilities` 层**：因为 typography 插件的 `.prose` 输出在 `components` 层，同层会因源码顺序被默认灰阶覆盖。（来源：`apps/web/app/globals.css` 第 992–997 行注释）
- **半透明混色必须走 sRGB 空间**：多处注释强调 `color-mix(in srgb, ..., transparent)` 而非 oklch，因为 transparent 在 oklch 中色相为 0/偏红，会把 `--muted` 拽向暖黄。（来源：`apps/web/app/globals.css` 第 723–725、753–756 行注释）
- **滚动条统一口径**：全局 `::-webkit-scrollbar` 固定 10px 宽、胶囊圆角，Firefox 侧通过 `@supports (-moz-appearance: none)` 写 `scrollbar-width: thin`；注释解释不能在全局直接写 `scrollbar-width` 的原因（Chrome 121+ 行为）。目录滚动条单独定义为 6px 细版。（来源：`apps/web/app/globals.css` 第 564–598、786–806 行）
- **主题切换需同时更新三处**：`data-theme` + `.dark` + `colorScheme`，否则输入框/滚动条不跟随。（来源：`apps/web/lib/theme.ts` 第 98–101 行注释）
- **`applyTheme` 默认关闭一帧过渡**：切换主题时先给 `body` 加 `theme-switching` 类抑制过渡，再在下一帧移除，避免整页颜色渐变闪烁。（来源：`apps/web/lib/theme.ts` 第 87–96 行）
- **`useTheme` 必须在 `ThemeProvider` 内使用**：未包裹时抛出错误。（来源：`apps/web/components/theme/theme-provider.tsx` 第 130–132 行）
- **`body` 背景透明**：背景交给 `html`，`body` 保持透明，使负 z-index 的辉光层可见。（来源：`apps/web/app/globals.css` 第 607–610 行）
- **中文排版优化**：`line-break: strict`、`text-spacing-trim: space-all`、`font-kerning: normal`、`text-wrap: balance`、`letter-spacing: -0.012em`。（来源：`apps/web/app/globals.css` 第 624–635 行）
- **交互过渡统一时长**：`a/button/summary/[role="button"]/input/textarea/select` 统一使用 `var(--motion-standard)` 与 `var(--ease-maple)` 缓动。（来源：`apps/web/app/globals.css` 第 642–654 行）
- **Admin 后台独立样式**：Vue 管理后台（`apps/admin`）使用独立的 `src/styles/base.css`，不与 Web 端共享 CSS，二者是并列的前端应用。

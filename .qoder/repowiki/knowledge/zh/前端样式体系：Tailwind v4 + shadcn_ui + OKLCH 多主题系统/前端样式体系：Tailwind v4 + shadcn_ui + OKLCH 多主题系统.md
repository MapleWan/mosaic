---
kind: frontend_style
name: 前端样式体系：Tailwind v4 + shadcn/ui + OKLCH 多主题系统
category: frontend_style
scope:
    - '**'
source_files:
    - apps/web/app/globals.css
    - apps/web/components.json
    - apps/web/postcss.config.mjs
    - apps/web/lib/theme.ts
    - apps/web/components/theme/theme-provider.tsx
    - apps/web/components/ui/button.tsx
    - apps/admin/src/styles/base.css
---

## 1. 整体方案

Mosaic 的 `apps/web`（Next.js 主站）与 `apps/admin`（Vue3 管理后台）采用两套独立的样式体系，而 `packages/shared` 仅暴露 TypeScript schema，不参与 UI。

- **主站 (`apps/web`)**：基于 Tailwind CSS v4 (`tailwindcss@4.3.5`) + PostCSS (`@tailwindcss/postcss`)，通过 `shadcn/ui` 的 `radix-nova` 风格生成基础组件，再在其之上叠加自定义 OKLCH 色板、玻璃拟态与三套可切换皮肤。图标使用 `lucide-react`，动画库为 `tw-animate-css`，排版插件为 `@tailwindcss/typography`。
- **管理后台 (`apps/admin`)**：不使用任何 UI 框架，直接手写轻量 CSS（`src/styles/base.css`），用 `:root` 变量定义颜色、圆角等 token，配合 Vue 单文件组件内联 `<style scoped>`。

## 2. 关键文件

| 文件 | 作用 |
| --- | --- |
| `apps/web/app/globals.css` | 全局入口：Tailwind/shadcn/tw-animate-css 导入、`@theme inline` 命名空间映射、六套同构 token 块、base/components/utilities 三层、玻璃拟态与氛围层 |
| `apps/web/components.json` | shadcn/ui 配置：`style: radix-nova`、`rsc: true`、`cssVariables: true`、`baseColor: stone`、别名 `ui -> @/components/ui` |
| `apps/web/postcss.config.mjs` | 仅启用 `@tailwindcss/postcss` |
| `apps/web/lib/theme.ts` | 主题逻辑纯函数：`Palette = mint|kraft|violet`、`Mode = light|dark|system`、Cookie 读写、`applyTheme()` 写 `data-theme` + `.dark` + `colorScheme`、首帧内联脚本 `THEME_INIT_SCRIPT` |
| `apps/web/components/theme/theme-provider.tsx` | React Context Provider，用 `useSyncExternalStore` + `MutationObserver` 订阅 DOM `data-theme` / class 变化，避免状态漂移 |
| `apps/web/components/ui/button.tsx` | 示例 shadcn 组件：`cva` 变体 + `data-slot` + `data-variant` + `data-size` 属性约定 |
| `apps/admin/src/styles/base.css` | 管理后台自维护 CSS 变量与组件类（`.btn`、`.card`、`.table`、`.modal-*`、`.badge-*`） |

## 3. 架构与约定

### 3.1 Token → Tailwind 命名空间映射
`globals.css` 中 `@theme inline { ... }` 把 CSS 变量（`--background`、`--primary`、`--radius`、`--font-body` 等）映射到 Tailwind 的 `bg-*`、`text-*`、`rounded-*`、`font-*` 工具类。注释明确要求必须 `inline`，否则 `[data-theme]` 上的覆盖会失效。

### 3.2 六套同构 token 块
按顺序声明：`html`（兜底 mint light）→ `html[data-theme="mint"]` → `html[data-theme="mint"].dark` → `html[data-theme="kraft"]` → `html[data-theme="kraft"].dark` → `html[data-theme="violet"]` → `html[data-theme="violet"].dark`。每块必须完整定义全部 token，注释说明「漏一个就会掉回 mint light」。

### 3.3 主题切换机制
- 首帧由 `lib/theme.ts` 导出的 `THEME_INIT_SCRIPT` 在 body 解析前同步执行，从 Cookie 读取 `maple_palette` / `maple_mode` 并写入 `documentElement.dataset.theme`、`.dark` class、`colorScheme`。
- 客户端由 `ThemeProvider` 通过 `MutationObserver` 监听 DOM 变化驱动 React 状态；`mode=system` 时监听 `prefers-color-scheme` 变化。
- 切换时给 `body` 加 `theme-switching` class，配合 `globals.css` 中 `transition: none !important` 抑制整页过渡。

### 3.4 三层 CSS 组织
`globals.css` 使用 Tailwind v4 的 `@layer base` / `@layer components` / `@layer utilities`：
- `base`：滚动条统一口径、`html/body/h1-h6` 基础排版、全局 `transition` 与 `:focus-visible`。
- `components`：`.glass-panel`、`.editor-surface`、`.toc-panel`、`.bar-pill`、`.agent-entry-in` 等语义化组件类。
- `utilities`：按 `data-theme` 作用域微调 shadcn 组件默认（如 `html[data-theme="mint"] [data-slot="card"]`），注释强调「不改 shadcn 组件默认」。

### 3.5 玻璃拟态与氛围层
- `body::before` 渲染 `--page-glow` 径向渐变辉光，`body::after` 渲染 SVG 噪点纹理（`mix-blend-mode` 在暗色下切换为 `screen`）。
- `.glass-panel` 在 `supports(backdrop-filter)` 下升级为毛玻璃，同时提供 `prefers-reduced-transparency` 降级。
- 半透明一律使用 `color-mix(in srgb, ..., transparent)`，注释解释不能在 oklch 空间混 transparent 会导致色相偏移。

### 3.6 管理后台样式约定
`base.css` 顶部注释写明「自写轻量 CSS，不引入 UI 框架」。约定包括：
- 所有变量集中在 `:root`（`--bg`、`--panel`、`--border`、`--text`、`--primary`、`--danger`、`--success`、`--warning`、`--radius`、sidebar 系列）。
- 组件类名采用 BEM 风格：`.btn`、`.btn-secondary`、`.btn-danger`、`.btn-sm`、`.card`、`.toolbar`、`.table`、`.badge-*`、`.alert-*`、`.modal-mask/.modal/.modal-header/.modal-body/.modal-footer`、`.pager`。
- 无响应式断点，布局依赖 flex 与百分比宽度。

## 4. 观察到的约定与约束

- **主题 token 完整性**：每个 `html[data-theme="..."]` 块必须定义全量 token，否则回退到兜底 mint light（见 `globals.css` 第 70–73 行注释）。
- **`@theme inline` 不可省略**：注释说明省略后 `[data-theme]` 覆盖失效（第 11 行注释）。
- **`data-theme` + `.dark` + `colorScheme` 三者必须同时更新**：`lib/theme.ts` 的 `applyTheme()` 注释明确这是输入框/滚动条跟随主题的必要条件（第 98–101 行）。
- **shadcn 组件通过 `data-slot` 被皮肤层定位**：`components/ui/button.tsx` 输出 `data-slot="button"`、`data-variant`、`data-size`，`globals.css` 的 `@layer utilities` 据此按主题微调（第 975–978 行注释）。
- **半透明一律用 `srgb` 空间混 transparent**：多处注释强调 oklch 混 transparent 会改变色相（第 723–726 行、第 753–756 行）。
- **减少动效/透明度偏好**：`prefers-reduced-transparency` 下关闭 backdrop-filter 与噪点；`prefers-reduced-motion` 下禁用 `.agent-entry-in` 动画。
- **管理后台禁止引入 UI 框架**：`base.css` 首行注释即声明（「自写轻量 CSS，不引入 UI 框架」）。
- **字体族按主题区分**：mint/violet 使用无衬线（含 PingFang SC、Noto Sans SC），kraft 使用衬线（Songti SC、Noto Serif SC、SimSun）。
- **容器宽度集中管理**：`--container-page: 86rem` 作为全站统一内容容器宽度，注释指出调宽窄只改这一行（第 63–67 行）。
- **shadcn 配置锁定**：`components.json` 固定 `style: radix-nova`、`baseColor: stone`、`cssVariables: true`、`tsx: true`、`rsc: true`，新增组件应通过 shadcn CLI 而非手工复制。

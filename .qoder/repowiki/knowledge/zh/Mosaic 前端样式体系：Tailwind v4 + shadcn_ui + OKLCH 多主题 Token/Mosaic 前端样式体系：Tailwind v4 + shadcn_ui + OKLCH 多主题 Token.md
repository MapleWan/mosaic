---
kind: frontend_style
name: Mosaic 前端样式体系：Tailwind v4 + shadcn/ui + OKLCH 多主题 Token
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

仓库包含两个前端应用，采用两套截然不同的样式方案：

- **`apps/web`（Next.js 主站）**：基于 Tailwind CSS v4、shadcn/ui（Radix Nova 风格）与 `tw-animate-css`，通过 CSS 自定义属性（CSS Variables）实现「色板 × 明暗模式」双维度主题。
- **`apps/admin`（Vue3 管理后台）**：纯手写轻量 CSS，不引入任何 UI 框架，仅用 `:root` 变量定义基础 token。

两者共享同一套业务语义（primary / destructive / muted / card 等），但实现路径独立。本卡片以 `apps/web` 为主，同时记录 `apps/admin` 的差异。

## 2. 关键文件与包

| 文件 | 作用 |
| --- | --- |
| `apps/web/components.json` | shadcn/ui 配置：`style: "radix-nova"`、`baseColor: "stone"`、`cssVariables: true`、图标库 lucide |
| `apps/web/app/globals.css` | 全局样式入口：Tailwind v4 `@import`、主题 token 块、基础层、玻璃拟态、prose 正文 |
| `apps/web/postcss.config.mjs` | PostCSS 插件：`@tailwindcss/postcss` |
| `apps/web/lib/theme.ts` | 主题逻辑：Palette/Mode 类型、Cookie 读写、`applyTheme`、首帧内联脚本 `THEME_INIT_SCRIPT` |
| `apps/web/components/theme/theme-provider.tsx` | React Context + MutationObserver 同步 DOM 主题状态 |
| `apps/web/components/theme/theme-controls.tsx` | 用户切换色板/明暗的 UI 入口 |
| `apps/admin/src/styles/base.css` | 管理后台自写 CSS，`:root` 变量 + 组件类名 |
| `apps/web/package.json` | 依赖：`tailwindcss@4.3.5`、`@tailwindcss/postcss`、`@tailwindcss/typography`、`tw-animate-css` |

## 3. 架构与设计约定

### 3.1 Tailwind v4 原子化 + CSS 变量 Token

`globals.css` 顶部使用 Tailwind v4 的新语法：

```css
@import "tailwindcss";
@import "tw-animate-css";
@import "shadcn/tailwind.css";
@plugin "@tailwindcss/typography";
```

并通过 `@custom-variant dark (&:where(.dark, .dark *));` 声明暗色变体，再在 `@theme inline { ... }` 中把 CSS 变量映射到 Tailwind 命名空间（`--color-*`、`--radius-*`、字体族等）。注释明确指出 `inline` 不可省略，否则 `[data-theme]` 上的覆盖会失效。

### 3.2 六套同构 Token 块（顺序即优先级）

`globals.css` 中以 `html[data-theme="mint"]` / `.dark` / `kraft` / `kraft.dark` / `violet` / `violet.dark` 六个选择器块完整定义全部 token，并附带一个兜底 `html` 块。注释强调：**每块必须定义全量 token，漏一个就会掉回 mint light**。这是强制性的结构约束。

Token 全部使用 OKLCH 色彩空间（如 `oklch(0.985 0.008 165)`），统一由 `--background`、`--foreground`、`--primary`、`--card`、`--border`、`--ring`、`--link`、`--chart-1..5`、`--sidebar-*`、`--radius`、字体族、`--glass-*`、`--page-glow`、`--noise-opacity`、`--motion-*`、`--ease-maple` 组成。

### 3.3 三调色板 × 亮/暗/系统 模式

`lib/theme.ts` 定义：

- `Palette = "mint" | "kraft" | "violet"`（薄荷晨雾 / 牛皮纸笺 / 紫藤暮光）
- `Mode = "light" | "dark" | "system"`
- Cookie 键：`maple_palette`、`maple_mode`，Max-Age 一年，SameSite=Lax
- `applyTheme()` 同时写入 `documentElement.dataset.theme`、`.dark` class 与 `colorScheme`，注释说明三者缺一不可，否则输入框/滚动条不跟随
- 首帧脚本 `THEME_INIT_SCRIPT` 以字符串形式内联到 HTML `<body>` 前执行，避免闪烁

### 3.4 主题持久化与 SSR 水合

`components/theme/theme-provider.tsx` 使用 `useSyncExternalStore` + `MutationObserver` 订阅 `<html>` 的 `data-theme` / `class` 变化，使任何直接改 DOM 的地方都能让 React 同步。`mode` 作为「用户意图」单独存 Cookie，因为无法从 DOM 反推。未水合前 `mode` / `resolvedMode` 回退到默认值，避免 aria/title 文案错位。

### 3.5 皮肤层按 data-theme 作用域微调

`globals.css` 的 `@layer utilities` 中，所有针对 shadcn 组件的覆盖都写在 `html[data-theme="mint"] [data-slot="card"]` 这类选择器下，注释说明这样能压过 shadcn 默认（如 `rounded-full`），但仍保持 0,2,x 特异性而非 `!important`。

### 3.6 文章正文（prose）

`@layer utilities` 中定义 `.prose-maple`，重写 `--tw-prose-*` 系列变量，并设置 `max-width: 44rem`、`line-height: 1.8`、中文断行 `line-break: strict`、`text-wrap: pretty`。注释解释必须放在 utilities 层，否则会被 typography 插件的 components 层覆盖。

### 3.7 玻璃拟态与氛围层

- `body::before` 渲染 `--page-glow` 径向渐变辉光（z-index -1）
- `body::after` 渲染 SVG 噪点纹理（`mix-blend-mode: multiply`，暗色下改为 `screen`）
- `.glass-panel` / `.glass-bar` / `.glass-bar-inline` / `.bar-pill` / `.glass-title` 构成一套玻璃质感组件，配合 `backdrop-filter` 与 `@supports` / `prefers-reduced-transparency` 降级
- 交互过渡统一使用 `var(--motion-standard)` 与 `var(--ease-maple)`

### 3.8 管理后台（apps/admin）

`src/styles/base.css` 是独立的轻量 CSS：`:root` 定义 `--bg`、`--panel`、`--border`、`--text`、`--primary`、`--danger`、`--success`、`--warning`、`--radius`、侧边栏变量；组件类名包括 `.btn`、`.btn-secondary`、`.btn-danger`、`.btn-sm`、`.card`、`.toolbar`、`.table`、`.badge-*`、`.alert-*`、`.muted`、`.empty`、`.pager`。无响应式断点，无主题切换。

## 4. 观察到的约定与约束

- **Tailwind v4 新语法**：使用 `@import "tailwindcss"` 而非 `tailwind.config.*`，PostCSS 仅注册 `@tailwindcss/postcss`。
- **shadcn/ui 配置固定**：`components.json` 中 `style: "radix-nova"`、`baseColor: "stone"`、`cssVariables: true`、`iconLibrary: "lucide"`、`aliases.ui -> @/components/ui`。
- **Token 完整性约束**：`globals.css` 中每个 `html[data-theme=...]` 块必须定义全部 token，否则回退到 mint light（源码注释明确说明）。
- **暗色变体声明位置**：`@custom-variant dark` 必须在 `@import` 之后声明，且选择器为 `&:where(.dark, .dark *)`。
- **`@theme inline` 必填**：注释指出省略会导致 `[data-theme]` 覆盖失效。
- **主题落盘三要素**：`applyTheme()` 必须同时设置 `dataset.theme`、`.dark` class、`colorScheme`，否则原生控件不跟随。
- **首帧脚本内联**：`THEME_INIT_SCRIPT` 以字符串形式注入 HTML，避免 hydration 闪烁。
- **皮肤覆盖层级**：所有针对 shadcn 的覆盖必须写在 `@layer utilities` 并以 `html[data-theme="..."]` 限定作用域，不使用 `!important`。
- **prose 层序**：`.prose-maple` 必须位于 `@layer utilities`，否则会因源码顺序被 typography 插件覆盖。
- **管理后台独立样式**：`apps/admin` 不使用 Tailwind/shadcn，全部样式集中在 `src/styles/base.css`，通过 BEM 风格类名组织。
- **颜色空间**：主站全部色值使用 OKLCH，禁止散落的十六进制色（除注释中的示例）。
- **动画时长**：统一使用 `--motion-quick` (150ms)、`--motion-standard` (200ms)、`--motion-slow` (250ms) 与 `--ease-maple` 缓动曲线。
- **无障碍降级**：`prefers-reduced-transparency` 媒体查询下关闭噪点与 backdrop-filter；`body.theme-switching` 下禁用所有 transition 以避免整页闪烁。

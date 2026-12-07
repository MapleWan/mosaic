---
kind: frontend_style
name: 前端样式体系：Tailwind v4 + shadcn/ui + OKLCH 多主题 Token
category: frontend_style
scope:
    - '**'
source_files:
    - apps/web/app/globals.css
    - apps/web/components.json
    - apps/web/lib/theme.ts
    - apps/web/postcss.config.mjs
    - apps/web/package.json
    - apps/web/components/ui/button.tsx
    - apps/web/components/theme/theme-provider.tsx
    - apps/web/components/theme/theme-controls.tsx
    - apps/admin/src/styles/base.css
---

## 1. 系统概览

Mosaic 的 `apps/web`（Next.js 主站）与 `apps/admin`（Vue3 管理后台）采用两套并行的样式方案：

- **主站**：基于 Tailwind CSS v4 (`@tailwindcss/postcss`) + shadcn/ui (Radix Nova 风格) + `class-variance-authority`，通过 CSS 自定义属性（CSS Variables）承载设计 Token，以 `html[data-theme]` + `.dark` 双维度切换主题。
- **管理后台**：纯手写轻量 CSS，不引入任何 UI 框架，仅用 `:root` 变量 + BEM 风格类名。

构建链路：`postcss.config.mjs` 注册 `@tailwindcss/postcss`；`app/globals.css` 中 `@import "tailwindcss"`、`@import "tw-animate-css"`、`@import "shadcn/tailwind.css"`、`@plugin "@tailwindcss/typography"`，由 Tailwind v4 在编译期生成原子类。

## 2. 关键文件

- `apps/web/components.json` — shadcn/ui 配置：`style: "radix-nova"`、`baseColor: "stone"`、`cssVariables: true`、`iconLibrary: "lucide"`，别名 `components/@/components`、`ui/@/components/ui`、`utils/@/lib/utils`。
- `apps/web/app/globals.css` — 全局样式入口，包含 theme token 映射、六套主题块、基础层、氛围层、玻璃拟态、皮肤层微调、`.prose-maple` 文章排版。
- `apps/web/lib/theme.ts` — 主题逻辑：`Palette = "mint" | "kraft" | "violet"` × `Mode = "light" | "dark" | "system"`，Cookie 持久化（`maple_palette` / `maple_mode`），`applyTheme()` 同时写 `data-theme`、`.dark`、`colorScheme`。
- `apps/web/components/ui/*.tsx` — shadcn/ui 组件（button、card、dialog、tabs、select、tooltip 等），均使用 `cva` + `data-slot="..."` 供皮肤层按主题覆盖。
- `apps/web/components/theme/theme-provider.tsx` / `theme-controls.tsx` — 客户端主题 Provider 与切换控件。
- `apps/admin/src/styles/base.css` — 管理后台自写样式，定义 `--bg/--panel/--border/--text/--primary/--danger/--success/--warning` 等变量及 `.btn/.card/.table/.badge` 等类。

## 3. 架构与约定

### 3.1 Token → Tailwind 命名空间映射
`globals.css` 中 `@theme inline { ... }` 把 CSS 变量映射为 Tailwind 语义色（`--color-background: var(--background)` 等）、字体族（`--font-sans: var(--font-body)`）和圆角（`--radius-*`）。注释强调必须加 `inline`，否则 `[data-theme]` 上的覆盖会失效。

### 3.2 六套同构主题块
`globals.css` 按顺序声明：兜底 `html` → `html[data-theme="mint"]` → `html[data-theme="mint"].dark` → `html[data-theme="kraft"]` → `html[data-theme="kraft"].dark` → `html[data-theme="violet"]` → `html[data-theme="violet"].dark`。每块都完整定义 `--background/--foreground/--primary/--muted/--destructive/--border/--input/--ring/--chart-1..5/--sidebar-*` 以及 `--radius`、`--font-body/title/code`、`--glass-*`、`--page-glow`、`--noise-opacity`、`--motion-*`、`--ease-maple`。注释说明「顺序与特异性即优先级」且「每块必须定义全量 token，漏一个就会掉回 mint light」。

### 3.3 暗色变体
通过 `@custom-variant dark (&:where(.dark, .dark *));` 定义，使 `.dark` 作用于 `html.dark` 及其后代。

### 3.4 分层组织
`globals.css` 明确分 7 个区块：① Token 映射 ② 主题块 ③ base 层 ④ 氛围层（辉光 + 噪点）⑤ components 层（`.glass-panel`、`.glass-bar`、`.bar-pill`、`.glass-title`）⑥ utilities 层（按 `data-theme` 覆盖 shadcn 默认）⑦ 文章正文（`.prose-maple`）。注释解释为何 prose 放在 utilities 层（避免被 typography 插件的 components 层覆盖）。

### 3.5 主题切换机制
`lib/theme.ts` 的 `applyTheme(palette, resolved, options)` 同步写入 `documentElement.dataset.theme`、`classList.toggle('dark')`、`style.colorScheme`，注释指出三者缺一不可，否则输入框/滚动条不跟随。首帧脚本 `THEME_INIT_SCRIPT` 内联到 HTML，在 body 解析前读取 Cookie 并同步写 DOM，避免闪烁。切换时给 `body` 加 `theme-switching` 类抑制整页过渡。

### 3.6 组件样式策略
shadcn/ui 组件统一输出 `data-slot="button"|"card"|"input"|...`，`globals.css` 的 `@layer utilities` 中通过 `html[data-theme="mint"] [data-slot="card"]` 等选择器覆盖默认圆角/阴影，从而不改 shadcn 源码即可定制皮肤。按钮等组件使用 `cva` 定义 `variant`/`size` 组合，配合 `cn()` 合并 className。

### 3.7 管理后台样式约定
`apps/admin/src/styles/base.css` 顶部注释写明「管理后台基础样式：自写轻量 CSS，不引入 UI 框架」。使用 `:root` 变量 + 扁平类名（`.field`、`.btn`、`.btn-secondary`、`.btn-danger`、`.btn-sm`、`.card`、`.toolbar`、`.table`、`.badge-{neutral|success|warning|danger}`、`.alert-error/success`、`.pager`）。

## 4. 约定与约束

- **颜色值使用 OKLCH**：所有主题色均以 `oklch(...)` 书写，保证感知均匀性。
- **主题必须成对出现**：每个 palette 必须同时提供 light 与 dark 块，且 token 集合一致（见 `globals.css` 注释）。
- **`@theme inline` 不可省略**：否则 `[data-theme]` 覆盖失效（见 `globals.css` 注释）。
- **`data-theme` + `.dark` + `colorScheme` 三处必须同时更新**：见 `lib/theme.ts` 中 `applyTheme` 注释。
- **shadcn 组件通过 `data-slot` 覆盖**：皮肤层只改 `html[data-theme="..."] [data-slot="..."]`，不修改组件源码。
- **管理后台不使用 shadcn/Tailwind**：`apps/admin` 完全自写 CSS，与主站样式体系隔离。
- **中文排版优化**：`body` 设置 `line-break: strict`、`text-spacing-trim: space-all`、`font-kerning: normal`；`.prose-maple` 中 blockquote 使用中文引号 `「」『』`。
- **无障碍回退**：`prefers-reduced-transparency` 下禁用 `backdrop-filter` 与噪点层；`prefers-reduced-motion` 未显式处理，但交互过渡统一使用 `var(--motion-standard)`。
- **动画时间统一**：`--motion-quick: 150ms`、`--motion-standard: 200ms`、`--motion-slow: 250ms`，缓动统一为 `--ease-maple: cubic-bezier(0.22, 1, 0.36, 1)`。

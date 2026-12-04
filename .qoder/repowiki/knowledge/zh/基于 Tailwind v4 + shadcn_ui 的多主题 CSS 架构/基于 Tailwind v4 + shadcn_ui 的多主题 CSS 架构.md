---
kind: frontend_style
name: 基于 Tailwind v4 + shadcn/ui 的多主题 CSS 架构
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
    - apps/web/components/ui/button.tsx
    - apps/web/package.json
---

## 1. 采用的系统/工具链

- **CSS 框架**：Tailwind CSS v4（`tailwindcss@4.3.5`），通过 `@import "tailwindcss"` 在 `apps/web/app/globals.css` 中引入，不再需要独立的 `tailwind.config.js`。
- **PostCSS 插件**：`postcss.config.mjs` 仅注册 `@tailwindcss/postcss`；同时启用 `@tailwindcss/typography`（`.prose-maple`）与 `tw-animate-css` 动画库。
- **UI 组件来源**：shadcn/ui（`components.json` 中 `style: "radix-nova"`, `baseColor: "stone"`, `cssVariables: true`），配合 Radix UI 原语（`radix-ui`）与 `class-variance-authority`（CVA）做变体管理。
- **图标**：`lucide-react`（`components.json` 中 `iconLibrary: "lucide"`）。
- **样式合并**：`clsx` + `cn`（来自 `@/lib/utils`）+ `tailwind-merge` 组合使用。
- **构建产物**：Next.js App Router（`next@16.4.6`），样式入口为 `app/globals.css`。

## 2. 关键文件

| 文件 | 作用 |
|---|---|
| `apps/web/app/globals.css` | 唯一全局样式入口：Tailwind/shadcn 导入、`@theme inline` token 映射、六套主题 token、基础层、氛围层、玻璃拟态、皮肤层、`.prose-maple` |
| `apps/web/components.json` | shadcn/ui 配置（Radix Nova 风格、`stone` 基色、`@/components/ui` 别名） |
| `apps/web/postcss.config.mjs` | PostCSS 插件注册 |
| `apps/web/lib/theme.ts` | 主题双维度模型（`Palette = mint|kraft|violet` × `Mode = light|dark|system`）、Cookie 读写、`applyTheme` 落 DOM 逻辑、首帧内联脚本源码 |
| `apps/web/components/theme/theme-provider.tsx` | React Context + `useSyncExternalStore` + `MutationObserver` 同步 DOM 上的 `data-theme` / `.dark` 变化 |
| `apps/web/components/theme/theme-controls.tsx` | 用户切换主题/模式的 UI 入口 |
| `apps/web/components/ui/*.tsx` | shadcn 生成的原子组件（如 `button.tsx` 用 CVA 定义 variant/size） |
| `apps/web/components/editor/editor.css` | Milkdown 编辑器局部样式 |

## 3. 架构与设计约定

### 3.1 Token → Tailwind 命名空间映射
`globals.css` 中 `@theme inline { ... }` 块把 CSS 变量（`--background`, `--primary`, `--chart-*`, `--sidebar-*`, `--radius*`, `--font-*`）映射到 Tailwind 的 `color-*` / `--tw-font-*` 命名空间。注释强调必须加 `inline`，否则 `[data-theme]` 上的覆盖会失效。

### 3.2 多主题（Palette）× 明暗（Mode）
- 三套色板：`mint`（薄荷晨雾，无衬线，大圆角）、`kraft`（牛皮纸笺，衬线，小圆角）、`violet`（紫藤暮光，玻璃质感）。
- 每套色板提供 light/dark 两套 token，共 6 个 `html[data-theme="..."]` 选择器块（含兜底 `html` 默认）。注释明确顺序即优先级，且“每块必须定义全量 token，漏一个就会掉回 mint light”。
- 明暗通过 `<html>` 上的 `.dark` class 控制，`@custom-variant dark (&:where(.dark, .dark *));` 自定义了 dark 变体。
- 运行时由 `lib/theme.ts` 的 `applyTheme(palette, resolved)` 写入 `documentElement.dataset.theme`、`classList.toggle('dark')`、`style.colorScheme`，三者缺一不可（注释说明否则输入框/滚动条不跟随）。
- 持久化：`maple_palette` 与 `maple_mode` Cookie（`Max-Age=365d; SameSite=Lax; Path=/`）。
- SSR 安全：`THEME_INIT_SCRIPT` 是内联字符串形式的首帧脚本，在 body 解析前执行，避免闪烁；React 侧用 `useSyncExternalStore` + `MutationObserver` 订阅 DOM 变更，保证任何直接改 DOM 的地方都能被 React 感知。

### 3.3 分层组织（按 `@layer`）
- `@layer base`：全局 reset、字体、`scroll-behavior: smooth`、`line-break: strict`、`text-spacing-trim`、统一过渡时长（`--motion-standard` / `--motion-quick` / `--motion-slow` + `--ease-maple`）。
- 氛围层（非 layer）：`body::before` 辉光（`--page-glow`）、`body::after` SVG 噪点（`--noise-opacity`），暗色下 `mix-blend-mode: screen`，并尊重 `prefers-reduced-transparency`。
- `@layer components`：`.glass-panel` / `.glass-bar` / `.glass-title` 等玻璃拟态类，带 `@supports (backdrop-filter: blur(1px))` 降级与 `prefers-reduced-transparency` 回退。
- `@layer utilities`：按 `data-theme` 作用域对 shadcn 组件微调（卡片圆角、悬停浮起、按钮圆角、标题高亮替换为纸张色块等），以及 `.prose-maple` 文章正文样式。注释解释 `.prose-maple` 必须放在 utilities 层以压过 typography 插件在 components 层输出的默认灰阶。

### 3.4 组件样式约定
- 所有 shadcn 组件通过 `data-slot="..."`（如 `data-slot="card"`、`data-slot="button"`）暴露给主题层进行作用域覆盖。
- 组件内部使用 CVA（`class-variance-authority`）声明 `variant` / `size`，并通过 `cn(...)` 合并 className。
- 颜色一律引用 CSS 变量（如 `bg-primary`、`border-border`、`text-muted-foreground`），禁止硬编码色值。

### 3.5 排版与可访问性
- 标题族用 `--font-title`，正文用 `--font-body`，代码用 `--font-code`，均指向同一套字体栈（含 PingFang SC / Noto Sans SC / Microsoft YaHei）。
- 中文断行：`line-break: strict` + `text-spacing-trim: space-all` + `font-kerning: normal`。
- 链接下划线使用 `text-decoration-thickness` + `text-underline-offset` + `color-mix` 半透明描边色。
- 引用块使用中文引号 `「」『』`，表格表头加粗、偶数行背景。

## 4. 观察到的约定与约束

- **Token 完整性约束**：每个 `html[data-theme="..."]` 块必须完整定义全部 token（background/foreground/card/popover/primary/secondary/muted/accent/destructive/border/input/ring/link/chart-*/sidebar-*/font-*/radius/glass-*/page-glow/noise-opacity），否则回退到兜底 mint light（见 `globals.css` 第 68 行注释）。
- **`@theme inline` 必填**：token 映射必须加 `inline`，否则 `[data-theme]` 覆盖失效（见 `globals.css` 第 11–12 行注释）。
- **主题切换三要素**：`applyTheme` 必须同时设置 `dataset.theme`、`.dark` class、`colorScheme`，否则浏览器原生控件不跟随（见 `lib/theme.ts` 第 99–101 行注释）。
- **首帧脚本位置**：`THEME_INIT_SCRIPT` 必须在 body 解析前执行，读取 Cookie 后同步写 DOM，避免闪烁（见 `lib/theme.ts` 第 128 行注释）。
- **`.prose-maple` 层级**：必须放在 `@layer utilities`，因为 typography 插件在 `components` 层输出，同层会因源码顺序被覆盖（见 `globals.css` 第 837–840 行注释）。
- **主题切换抑制过渡**：切换时给 `body` 添加 `theme-switching` class，禁用所有 transition，一帧后移除（见 `lib/theme.ts` 的 `suppressTransitionOnce` 与 `globals.css` 第 620–627 行）。
- **无障碍降级**：`prefers-reduced-transparency` 媒体查询下关闭噪点层与 backdrop-filter（`globals.css` 第 658–662、693–701、717–723 行）。
- **组件数据契约**：组件通过 `data-slot` / `data-variant` / `data-size` 属性暴露状态，供主题层按 `data-theme` 作用域覆盖（见 `components/ui/button.tsx` 第 57–59 行）。
- **颜色取值规范**：全局 token 使用 OKLCH 色彩空间（`oklch(...)`），交互元素统一使用 `var(--motion-standard)` / `var(--ease-maple)` 作为过渡时长与时序函数。
- **响应式策略**：未使用断点类，而是依赖 Tailwind 默认的容器宽度（`.prose-maple` 固定 `max-width: 44rem`）与 `prefers-reduced-transparency` 媒体查询做能力降级。

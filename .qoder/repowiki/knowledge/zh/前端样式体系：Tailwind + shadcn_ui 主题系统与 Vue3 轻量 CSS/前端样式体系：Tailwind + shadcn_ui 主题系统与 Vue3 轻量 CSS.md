---
kind: frontend_style
name: 前端样式体系：Tailwind + shadcn/ui 主题系统与 Vue3 轻量 CSS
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
    - apps/web/components/ui/button.tsx
    - apps/web/components/ui/card.tsx
    - apps/web/components/ui/dialog.tsx
    - apps/web/components/ui/tabs.tsx
    - apps/admin/src/styles/base.css
---

## 1. 整体方案

仓库包含两个独立的前端应用，各自采用不同的样式策略：

- **`apps/web`（Mosaic 主站）**：基于 Next.js App Router + Tailwind CSS v4 + shadcn/ui（Radix Nova 风格）+ `tw-animate-css` + `@tailwindcss/typography`。主题通过 CSS 变量 + `data-theme` + `.dark` class 三件套驱动，支持 mint / kraft / violet 三种色板与 light / dark / system 三种模式。
- **`apps/admin`（管理后台）**：基于 Vue3 + Vite，**不引入任何 UI 框架**，仅使用一份手写 CSS（`src/styles/base.css`），通过 `:root` 自定义属性定义基础 token。

两者之间没有共享的 CSS 包或设计系统包；样式约定只在各自应用内生效。

## 2. 关键文件

| 文件 | 作用 |
| --- | --- |
| `apps/web/postcss.config.mjs` | 启用 `@tailwindcss/postcss` |
| `apps/web/app/globals.css` | 全局入口：Tailwind 导入、`@theme inline` 映射、六套主题 token、base/components/utilities 三层、`.prose-maple` 正文样式 |
| `apps/web/components.json` | shadcn/ui 配置（`style: "radix-nova"`、`baseColor: "stone"`、`cssVariables: true`、`iconLibrary: "lucide"`） |
| `apps/web/lib/theme.ts` | 主题纯函数库：Palette/Mode 类型、Cookie 读写、`applyTheme`、首帧脚本源码 |
| `apps/web/components/theme/theme-provider.tsx` | React Context + `MutationObserver` 订阅 DOM 变更，暴露 `useTheme` |
| `apps/web/components/theme/theme-controls.tsx` | 主题切换 UI |
| `apps/web/components/ui/*` | shadcn/ui 生成的原子组件（button/card/dialog/tabs 等） |
| `apps/admin/src/styles/base.css` | 管理后台全部样式（`:root` 变量 + `.btn/.card/.table/.badge` 等类） |
| `apps/admin/package.json` | 确认未引入 UI 框架依赖 |

## 3. 架构与约定

### 3.1 Mosaic（Next.js）

- **CSS 架构分层**：`globals.css` 中按 `@layer base` → `@layer components` → `@layer utilities` 组织，注释明确说明各层职责（如 typography 插件输出在 components 层，因此正文覆盖必须放在更高层）。
- **Token 命名空间**：通过 `@theme inline { --color-* }` 把 CSS 变量映射到 Tailwind 颜色命名空间，使 `bg-background`、`text-primary` 等类名可用。同时定义 `--radius-sm/md/lg/xl/2xl/3xl/4xl` 与 `--container-page: 86rem` 等设计 token。
- **主题机制**：`html[data-theme="mint"]` / `html[data-theme="kraft"]` / `html[data-theme="violet"]` 三个选择器分别定义亮色与暗色两套 token（共 7 个规则块，含一个兜底 `html` 块）。每个块必须完整声明所有变量，否则回退到 mint light。
- **暗色变体**：使用 `@custom-variant dark (&:where(.dark, .dark *));` 定义，并配合 `body.theme-switching` 在切换时抑制过渡。
- **氛围层**：`body::before` 渲染 `--page-glow` 径向渐变辉光，`body::after` 渲染 SVG 噪点纹理（`mix-blend-mode: multiply`，暗色下改为 `screen`），并通过 `prefers-reduced-transparency` 媒体查询降级。
- **玻璃拟态**：`.glass-panel` / `.glass-bar` / `.editor-surface` / `.bar-pill` / `.glass-title` 等类封装统一效果，使用 `backdrop-filter: blur()` + `saturate()`，并通过 `@supports` 与 `prefers-reduced-transparency` 做降级。
- **文章正文**：`.prose-maple` 覆盖 `@tailwindcss/typography` 的 `--tw-prose-*` 变量，提供 `max-width: 44rem` 与 `.prose-wide`（52rem）两种宽度。
- **皮肤层微调**：`@layer utilities` 中以 `html[data-theme="mint"] [data-slot="card"]` 等形式覆盖 shadcn 组件默认样式（圆角、阴影、hover 浮起），避免修改组件源码。
- **字体**：`--font-body` / `--font-title` / `--font-code` 三组字体族，mint/violet 用无衬线（含 PingFang SC、Noto Sans SC），kraft 用衬线（Songti SC、Noto Serif SC）。
- **中文排版**：`line-break: strict`、`text-spacing-trim: space-all`、`text-wrap: balance` / `pretty`、`font-kerning: normal`。
- **交互过渡**：统一使用 `--motion-quick: 150ms` / `--motion-standard: 200ms` / `--motion-slow: 250ms` 与 `--ease-maple: cubic-bezier(0.22, 1, 0.36, 1)`。
- **主题运行时**：`lib/theme.ts` 导出 `applyTheme(palette, resolved)`，写入 `data-theme` + `.dark` + `colorScheme` 三处；`theme-provider.tsx` 用 `useSyncExternalStore` + `MutationObserver` 同步 DOM 状态到 React，mode 通过 Cookie `maple_palette` / `maple_mode` 持久化（SameSite=Lax，一年有效期）。

### 3.2 Admin（Vue3）

- **零框架**：`base.css` 顶部注释写明“自写轻量 CSS，不引入 UI 框架”。
- **Token**：`:root` 定义 `--bg` / `--panel` / `--border` / `--text` / `--text-muted` / `--primary` / `--danger` / `--success` / `--warning` / `--radius` / `--sidebar-*`。
- **组件类**：`.field`、`.btn`（含 `.btn-secondary`、`.btn-danger`、`.btn-sm`）、`.card`、`.toolbar`、`.table`、`.badge`（含 `.badge-neutral/success/warning/danger`）、`.alert`（含 `.alert-error`、`.alert-success`）、`.muted`、`.empty`、`.pager`。
- **表单**：`input/textarea/select` 统一继承 `font: inherit`，focus 时使用 `color-mix(in srgb, var(--primary) 30%, transparent)` 描边。

## 4. 观察到的约定与约束

- **Mosaic 的主题变量必须在 `@import` 之后声明**：`globals.css` 第 6 行注释明确要求暗色变体在 import 之后定义，且需同时覆盖 `.dark` 自身与后代（`&:where(.dark, .dark *)`）。
- **每个主题块必须完整声明全量 token**：`globals.css` 第 70–73 行注释指出，顺序为 `html → mint → mint.dark → kraft → kraft.dark → violet → violet.dark`，漏掉任一变量会回退到 mint light。
- **`@theme inline` 不可省略**：注释说明否则 `[data-theme]` 上的覆盖失效，`bg-background/80` 也会坏。
- **正文样式必须放在 `utilities` 层**：`globals.css` 第 903–906 行注释解释，typography 插件的 `.prose` 在 components 层输出，同层会被重定义的 `--tw-prose-*` 覆盖回默认灰阶。
- **shadcn/ui 组件通过 `components.json` 统一管理**：`style: "radix-nova"`、`rsc: true`、`tsx: true`、`baseColor: "stone"`、`cssVariables: true`、`prefix: ""`、`iconLibrary: "lucide"`，别名 `ui -> @/components/ui`。
- **主题切换必须同时更新三处 DOM**：`lib/theme.ts` 第 98–116 行注释要求 `data-theme` + `.dark` + `colorScheme` 必须同时设置，否则输入框/滚动条不跟随。
- **主题切换首帧禁用过渡**：`suppressTransitionOnce()` 给 `body` 加 `theme-switching` 类，对应 `globals.css` 中 `body.theme-switching, body.theme-switching *` 的 `transition: none !important`。
- **管理后台不使用 UI 框架**：`base.css` 开头注释明确这一约束，所有样式以手写 CSS 类实现。
- **响应式策略**：Mosaic 主要依赖 Tailwind 工具类（断点由 Tailwind 提供），未看到独立的 `@media` 断点文件；`prefers-reduced-transparency` 用于无障碍降级。
- **颜色模型**：主题色值统一使用 `oklch(...)`，透明度使用 `/ alpha` 语法（如 `oklch(1 0 0 / 12%)`），混色使用 `color-mix(in srgb, ...)`。

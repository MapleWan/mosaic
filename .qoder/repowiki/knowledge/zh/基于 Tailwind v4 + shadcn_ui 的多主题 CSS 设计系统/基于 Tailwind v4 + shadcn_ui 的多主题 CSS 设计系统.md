---
kind: frontend_style
name: 基于 Tailwind v4 + shadcn/ui 的多主题 CSS 设计系统
category: frontend_style
scope:
    - '**'
source_files:
    - apps/web/app/globals.css
    - apps/web/postcss.config.mjs
    - apps/web/components.json
    - apps/web/lib/theme.ts
    - apps/web/components/theme/theme-provider.tsx
    - apps/web/app/layout.tsx
    - apps/web/package.json
---

## 1. 技术栈与工具链

- **CSS 框架**: Tailwind CSS v4（`tailwindcss@4.3.5`），通过 `@import "tailwindcss"` 引入，不再使用 `tailwind.config.js`。
- **构建管线**: PostCSS 仅启用 `@tailwindcss/postcss`（见 `apps/web/postcss.config.mjs`）。
- **组件库**: 基于 shadcn/ui（`shadcn@^4.23.1`），采用 `radix-nova` 风格、`stone` 基础色、启用 CSS 变量模式；组件源码位于 `apps/web/components/ui/`，由 `components.json` 管理别名（`@/components/ui` → `ui`）。
- **图标**: `lucide-react`。
- **排版**: `@tailwindcss/typography` 插件，自定义 `.prose-maple` 覆盖默认 prose。
- **动画**: `tw-animate-css` 提供原子化动画类。
- **实用工具**: `class-variance-authority` + `clsx` + `tailwind-merge` + `cn`（`@/lib/utils`）用于组合 className。

## 2. 核心文件

- `apps/web/app/globals.css`：唯一样式入口，承载全部设计 token、主题块、基础层、氛围层、玻璃拟态与正文样式。
- `apps/web/components.json`：shadcn/ui 配置（style=radix-nova, rsc=true, tsx=true, baseColor=stone, cssVariables=true）。
- `apps/web/lib/theme.ts`：主题逻辑纯函数模块（Palette × Mode 双维度）。定义 Cookie key (`maple_palette`, `maple_mode`)、默认值 (`mint` / `system`)、类型守卫、Cookie 读写、`applyTheme`（同时写 `data-theme`、`.dark`、`colorScheme`）、以及首帧内联脚本 `THEME_INIT_SCRIPT`。
- `apps/web/components/theme/theme-provider.tsx`：React Context Provider，用 `useSyncExternalStore` + `MutationObserver` 订阅 `<html>` 的 `data-theme` / `class` 变化，暴露 `palette`、`mode`、`resolvedMode`、`setPalette`、`setMode`。
- `apps/web/app/layout.tsx`：根布局，注入 `THEME_INIT_SCRIPT` 到 `<head>`，包裹 `ThemeProvider`，并设置 `<html data-theme="mint">`。

## 3. 架构与设计约定

### 3.1 Token 体系（CSS 变量 + Tailwind `@theme inline`）

`globals.css` 在 `@theme inline { ... }` 中将 CSS 变量映射为 Tailwind 命名空间：
- 语义色：`--background` / `--foreground` / `--primary` / `--secondary` / `--muted` / `--accent` / `--destructive` / `--border` / `--input` / `--ring` / `--link`。
- 图表色：`--chart-1` ~ `--chart-5`。
- 侧边栏色：`--sidebar*` 系列。
- 圆角：`--radius-sm` ~ `--radius-4xl`，均基于 `--radius` 计算。
- 字体：`--font-body` / `--font-title` / `--font-code`，分别指向无衬线、衬线、等宽字族，包含 PingFang SC / Noto Sans SC / Songti SC 等中文字体回退。
- 动效：`--motion-quick` (150ms) / `--motion-standard` (200ms) / `--motion-slow` (250ms) / `--ease-maple` (cubic-bezier(0.22, 1, 0.36, 1))。
- 氛围：`--page-glow`（径向渐变辉光）、`--noise-opacity`（噪点叠加）、`--glass-*`（毛玻璃参数）。

所有颜色使用 **OKLCH** 色彩空间，保证感知均匀性。

### 3.2 多主题系统（三套色板 × 亮/暗）

六套同构 token 块按顺序声明，利用 CSS 层叠优先级覆盖：
1. 兜底（`html`，即 mint light）
2. `html[data-theme="mint"]`
3. `html[data-theme="mint"].dark`
4. `html[data-theme="kraft"]`
5. `html[data-theme="kraft"].dark`
6. `html[data-theme="violet"]`
7. `html[data-theme="violet"].dark`

每块必须定义全量 token，注释明确说明「漏一个就会掉回 mint light」。

- **mint（薄荷晨雾）**：冷绿调，大圆角，无衬线，强辉光背景。
- **kraft（牛皮纸笺）**：暖米色调，小圆角，衬线字体，纸张纹理（`--noise-opacity: 0.035`），禁用渐变下划线标题。
- **violet（紫藤暮光）**：柔和紫色调，玻璃质感，无衬线。

### 3.3 主题切换运行时

- 用户意图（`mode`：light/dark/system）与当前生效（`resolvedMode`：light/dark）分离存储于 Cookie。
- `applyTheme` 同步写入三个位置：`documentElement.dataset.theme`、`.dark` class、`colorScheme`，避免输入框/滚动条不跟随。
- 首帧通过内联脚本（`THEME_INIT_SCRIPT`）在 body 解析前读取 Cookie 并同步写 DOM，防止闪烁。
- React 端 `ThemeProvider` 用 `MutationObserver` 监听 DOM 变化，任何直接改 DOM 的地方都能让 React 状态同步。
- 切换时给 `body` 加 `theme-switching` 类，配合全局 transition 规则抑制整页过渡。

### 3.4 分层策略（`@layer`）

- `base`：重置、`html/body/h1-h6` 基础样式、统一交互过渡、`focus-visible`。
- `components`：玻璃拟态 `.glass-panel` / `.glass-bar` / `.glass-title`，含 `backdrop-filter` 降级与 `prefers-reduced-transparency` 回退。
- `utilities`：皮肤层微调（按 `data-theme` 作用域覆盖 shadcn 组件默认）、`.prose-maple` 正文样式。注释解释为何 prose 放在 utilities 层——因为 typography 插件输出在 components 层，同层会被默认灰阶覆盖。

### 3.5 响应式与可访问性

- 使用 Tailwind v4 的容器查询与任意断点语法（如 `max-[800px]:...`）进行响应式处理。
- 尊重 `prefers-reduced-transparency`：隐藏噪点层、禁用 backdrop-filter。
- 中文排版优化：`line-break: strict`、`text-spacing-trim: space-all`、`font-kerning: normal`。
- 无障碍：SkipLink、`focus-visible` 轮廓、`aria-*` 属性由 Radix/shadcn 组件提供。

## 4. 观察到的约定与约束

- **颜色一律使用 OKLCH**，不在 CSS 中使用 hex/rgb 作为主题色值。
- **新增主题色板需遵循固定格式**：在 `globals.css` 中追加一对 `html[data-theme="xxx"]` 与 `html[data-theme="xxx"].dark` 块，且必须定义全部 token（注释明确要求）。
- **Tailwind 配置为零**：不使用 `tailwind.config.*`，所有扩展通过 `@import`、`@plugin`、`@theme inline`、`@custom-variant` 完成。
- **shadcn 组件不可直接修改**：皮肤差异通过 `@layer utilities` 中按 `data-theme` 作用域的覆盖实现，注释强调「不改 shadcn 组件默认」。
- **Glass 效果必须有降级**：所有 `backdrop-filter` 用法都伴随 `@supports` 检测与 `prefers-reduced-transparency` 回退。
- **主题 Cookie 规范**：键名固定为 `maple_palette` / `maple_mode`，有效期一年，`SameSite=Lax`，值被类型守卫校验，非法值回退到默认值。
- **组件 className 组合**：统一通过 `cn(...)` 合并，避免冲突；交互元素使用统一的 transition 时长与缓动函数（`var(--motion-standard)` + `var(--ease-maple)`）。
- **正文渲染**：统一使用 `.prose-maple` 而非默认的 `.prose`，以复用项目自定义的配色、字号、引用、代码块等样式。

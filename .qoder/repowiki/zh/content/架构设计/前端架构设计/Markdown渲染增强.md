# Markdown渲染增强

<cite>
**本文引用的文件**
- [README.md](file://README.md)
- [markdown-renderer.tsx](file://apps/web/components/markdown/markdown-renderer.tsx)
- [code-block.tsx](file://apps/web/components/markdown/code-block.tsx)
- [mermaid-block.tsx](file://apps/web/components/markdown/mermaid-block.tsx)
- [rehype-mermaid-block.ts](file://apps/web/lib/rehype-mermaid-block.ts)
- [rehype-normalize-breaks.ts](file://apps/web/lib/rehype-normalize-breaks.ts)
- [rehype-normalize-code-lang.ts](file://apps/web/lib/rehype-normalize-code-lang.ts)
- [editor-markdown-preview.tsx](file://apps/web/components/editor/markdown-preview.tsx)
- [settings-markdown-preview.tsx](file://apps/web/components/settings/markdown-preview.tsx)
- [globals.css](file://apps/web/app/globals.css)
- [profile-page.tsx](file://apps/web/app/u/[username]/page.tsx)
</cite>

## 目录

1. [引言](#引言)
2. [项目结构](#项目结构)
3. [核心组件](#核心组件)
4. [架构总览](#架构总览)
5. [关键组件详解](#关键组件详解)
6. [依赖关系分析](#依赖关系分析)
7. [性能与体积考量](#性能与体积考量)
8. [故障排查](#故障排查)
9. [结论](#结论)

## 引言

本仓库是一套平台化的多用户写作与发布系统，前端主站基于 Next.js App Router，后端为 NestJS API。本文聚焦于「Markdown 渲染增强」这条技术链路：正文如何从原始 Markdown 文本，经过 remark、rehype 插件链与 React 组件映射，最终输出带语法高亮、标题锚点、表格无障碍、图片懒加载、Mermaid 图表以及可复制代码块的页面内容。

该能力同时服务于三个场景：

- 阅读页服务端渲染，使用 `react-markdown` 的异步版本，保证异步 rehype 插件可用。
- 写作页实时预览，使用客户端钩子版本，保持与成稿一致的代码高亮和图表行为。
- 设置页实时预览，同样复用同一套插件链与组件表，避免三处实现漂移。

整体设计目标是：**一处渲染管线、三处消费；自定义节点通过 hast 改写 + components 表映射；Mermaid 按需加载、失败回退源码；代码块统一提供剪贴板复制。**

**章节来源**
- [README.md:1-30](file://README.md#L1-L30)

## 项目结构

Markdown 渲染相关代码集中在 `apps/web` 中，分为「组件层」和「lib 工具层」两部分：

| 层级 | 路径 | 职责 |
|---|---|---|
| 组件层 | `apps/web/components/markdown/markdown-renderer.tsx` | 阅读页服务端 Markdown 渲染入口 |
| 组件层 | `apps/web/components/markdown/code-block.tsx` | 代码块容器与复制按钮 |
| 组件层 | `apps/web/components/markdown/mermaid-block.tsx` | Mermaid 图表解析、全屏缩放与拖拽 |
| 组件层 | `apps/web/components/editor/markdown-preview.tsx` | 写作页客户端预览 |
| 组件层 | `apps/web/components/settings/markdown-preview.tsx` | 设置页客户端预览 |
| lib 层 | `apps/web/lib/rehype-normalize-code-lang.ts` | 代码语言类名小写归一化 |
| lib 层 | `apps/web/lib/rehype-mermaid-block.ts` | 把 mermaid 代码块改写为自定义节点 |
| lib 层 | `apps/web/lib/rehype-normalize-breaks.ts` | 把残留换行标签替换为真实 br 元素 |
| 样式层 | `apps/web/app/globals.css` | prose-maple 主题、`.prose-wide`、`.prose-full`、`.prose-journal` 等宽度变体 |
| 页面层 | `apps/web/app/u/[username]/page.tsx` | 个人主页，在「关于我」区块使用 `.prose-full` 铺满显示 |

```mermaid
graph TB
subgraph "Markdown 渲染层"
Renderer["阅读页渲染器<br/>MarkdownRenderer"]
EditorPreview["写作页预览<br/>MarkdownPreview"]
SettingsPreview["设置页预览<br/>SettingsMarkdownPreview"]
ProfilePage["个人主页<br/>ProfilePage"]
end
subgraph "rehype 插件链"
NormalizeLang["代码语言归一化"]
MermaidBlockPlugin["Mermaid 节点改写"]
NormalizeBreaks["换行标签归一化"]
Slug["标题 slug"]
PrettyCode["语法高亮"]
end
subgraph "React 组件映射"
CodeBlock["代码块容器<br/>CodeBlock"]
MermaidComponent["Mermaid 图表<br/>MermaidBlock"]
LinkHandler["链接处理"]
ImageHandler["图片处理"]
TableHandler["表格处理"]
HeadingHandlers["标题锚点"]
end
subgraph "CSS 宽度变体"
ProseWide[".prose-wide<br/>54rem"]
ProseFull[".prose-full<br/>none"]
ProseJournal[".prose-journal<br/>紧凑卡片"]
end
Renderer --> NormalizeLang
Renderer --> MermaidBlockPlugin
Renderer --> NormalizeBreaks
Renderer --> Slug
Renderer --> PrettyCode
EditorPreview --> NormalizeLang
EditorPreview --> MermaidBlockPlugin
EditorPreview --> NormalizeBreaks
EditorPreview --> Slug
EditorPreview --> PrettyCode
SettingsPreview --> NormalizeLang
SettingsPreview --> MermaidBlockPlugin
SettingsPreview --> NormalizeBreaks
SettingsPreview --> Slug
SettingsPreview --> PrettyCode
ProfilePage --> Renderer
Renderer --> CodeBlock
MermaidBlockPlugin --> MermaidComponent
Renderer --> LinkHandler
Renderer --> ImageHandler
Renderer --> TableHandler
Renderer --> HeadingHandlers
Renderer --> ProseWide
Renderer --> ProseFull
Renderer --> ProseJournal
```

**图示来源**
- [markdown-renderer.tsx:1-167](file://apps/web/components/markdown/markdown-renderer.tsx#L1-L167)
- [editor-markdown-preview.tsx:1-165](file://apps/web/components/editor/markdown-preview.tsx#L1-L165)
- [settings-markdown-preview.tsx:1-39](file://apps/web/components/settings/markdown-preview.tsx#L1-L39)
- [profile-page.tsx:283-295](file://apps/web/app/u/[username]/page.tsx#L283-L295)
- [globals.css:1059-1071](file://apps/web/app/globals.css#L1059-L1071)
- [rehype-normalize-code-lang.ts:1-61](file://apps/web/lib/rehype-normalize-code-lang.ts#L1-L61)
- [rehype-mermaid-block.ts:1-57](file://apps/web/lib/rehype-mermaid-block.ts#L1-L57)
- [rehype-normalize-breaks.ts:1-40](file://apps/web/lib/rehype-normalize-breaks.ts#L1-L40)

**章节来源**
- [markdown-renderer.tsx:1-167](file://apps/web/components/markdown/markdown-renderer.tsx#L1-L167)
- [editor-markdown-preview.tsx:1-165](file://apps/web/components/editor/markdown-preview.tsx#L1-L165)
- [settings-markdown-preview.tsx:1-39](file://apps/web/components/settings/markdown-preview.tsx#L1-L39)
- [profile-page.tsx:283-295](file://apps/web/app/u/[username]/page.tsx#L283-L295)

## 核心组件

### 阅读页渲染器

阅读页使用 `MarkdownAsync`，因为 `rehype-pretty-code` 的 transformer 是异步的，同步版本无法承载。渲染器负责：

- 空正文兜底提示。
- 可选的 prose 容器，默认开启，用于嵌入式短文本时可关闭。
- 注册 remark 与 rehype 插件链。
- 注册 `components` 表，把 hast 节点映射到 React 组件。
- 对外暴露 `content`、`className`、`prose` 三个属性。

插件顺序非常关键：代码语言归一化必须排在 pretty-code 之前；Mermaid 节点改写也必须排在 pretty-code 之前，否则 shiki 会把 mermaid 源码拆成 span，客户端拿不到原文。

**章节来源**
- [markdown-renderer.tsx:14-34](file://apps/web/components/markdown/markdown-renderer.tsx#L14-L34)
- [markdown-renderer.tsx:140-167](file://apps/web/components/markdown/markdown-renderer.tsx#L140-L167)

### 代码块容器

代码块是一个客户端组件，作用是在 `rehype-pretty-code` 产出的 `<pre>` 外层包一层容器，并在右上角提供复制按钮。其设计要点包括：

- 不修改 `pre` 上的 `data-language`、`data-theme`、`tabindex`、`style` 等属性，这些会透传到内层 `pre`，样式不受影响。
- 复制内容取自 `innerText`，保留每行换行；按钮是兄弟节点，不会被算进复制文本。
- 非安全上下文或剪贴板权限被拒绝时静默失败，不打扰阅读体验。
- mermaid 块走自定义节点，不产生 `pre`，因此不受此组件影响。

**章节来源**
- [code-block.tsx:1-60](file://apps/web/components/markdown/code-block.tsx#L1-L60)

### Mermaid 图表组件

Mermaid 图表组件承担解析、主题跟随、失败回退与全屏预览四件事：

- 模块级延迟加载 `mermaid`，没有图表时不会进入 bundle。
- 使用自增 id 满足 `mermaid.render` 全文档唯一 id 的要求。
- 通过 `MutationObserver` 订阅 `html` 元素的 class 与 `data-theme`，主题变化后重新渲染。
- 解析失败时显示源码，并清理 mermaid 可能留在 body 的错误占位节点。
- 全屏预览支持 50%–300% 缩放、鼠标拖拽平移、触摸原生滚动、键盘无障碍描述。

**章节来源**
- [mermaid-block.tsx:22-41](file://apps/web/components/markdown/mermaid-block.tsx#L22-L41)
- [mermaid-block.tsx:64-125](file://apps/web/components/markdown/mermaid-block.tsx#L64-L125)
- [mermaid-block.tsx:127-275](file://apps/web/components/markdown/mermaid-block.tsx#L127-L275)

### 写作页预览

写作页预览使用 `MarkdownHooks`，因为它是客户端组件，需要支持异步 rehype 插件与 fallback。它复用了阅读页的：

- 相同 pretty-code 双主题配置。
- 相同 heading slug。
- 相同链接、图片、表格处理。
- 相同 mermaid 与代码块组件。

这样做的价值是：预览与成稿保持一致，减少“编辑器里好看、发布后不一样”的问题。

**章节来源**
- [editor-markdown-preview.tsx:1-30](file://apps/web/components/editor/markdown-preview.tsx#L1-L30)
- [editor-markdown-preview.tsx:129-165](file://apps/web/components/editor/markdown-preview.tsx#L129-L165)

### 设置页预览

设置页预览此前使用同步 react-markdown，代价是没有 shiki 高亮。升级后改为 `MarkdownHooks`，获得：

- 异步 rehype 插件支持。
- 代码高亮。
- 把 `</br>` 等残留换行标签归一成真正换行。
- 复用 `prose-maple` 样式。

**章节来源**
- [settings-markdown-preview.tsx:1-39](file://apps/web/components/settings/markdown-preview.tsx#L1-L39)

### 个人主页「关于我」布局对齐

个人主页的「关于我」区块由 `ProfilePage` 渲染，调用 `MarkdownRenderer` 展示 `profile.aboutMd`。为了让这段 Markdown 内容与同页的公开空间卡片、文章列表左右对齐，模板传入 `className="prose-full"`，配合全局样式中的 `.prose-maple.prose-full { max-width: none; }`，使正文不再受 `prose-maple` 默认的 `max-width: 44rem` 限制，从而在 `max-w-page = 86rem` 的宽容器中铺满显示。

这一做法与文章详情页使用的 `.prose-wide`（`max-width: 54rem`）形成互补：前者适合单篇长文，后者适合嵌入在更宽页面骨架中的简介段落。两者都通过双类名提高特异性，确保覆盖 Tailwind Typography 插件自身的 `max-width`。

**章节来源**
- [profile-page.tsx:283-295](file://apps/web/app/u/[username]/page.tsx#L283-L295)
- [globals.css:1059-1071](file://apps/web/app/globals.css#L1059-L1071)

## 架构总览

下图展示 Markdown 从字符串到 DOM 的完整流程，以及三处消费端如何共享同一套插件与组件映射，同时说明 CSS 宽度变体如何作用于渲染结果。

```mermaid
sequenceDiagram
participant Content as "Markdown 正文"
participant Renderer as "MarkdownRenderer"
participant Hooks as "MarkdownHooks"
participant Plugins as "rehype 插件链"
participant Components as "components 组件表"
participant Mermaid as "MermaidBlock"
participant Code as "CodeBlock"
participant Styles as "prose-maple 宽度变体"
Content->>Renderer : 传入 content + className
Renderer->>Plugins : remarkGfm + 代码语言归一化 + mermaid 改写 + 换行归一化 + slug + 语法高亮
Plugins-->>Components : 产出 hast 节点
Components-->>Code : pre 映射到代码块容器
Components-->>Mermaid : mermaid-block 映射到图表组件
Components-->>Renderer : a / img / table / h1-h4 映射
Renderer-->>Styles : 应用 .prose-maple + .prose-wide/.prose-full/.prose-journal
Styles-->>Content : 输出 HTML
Content->>Hooks : 传入 content
Hooks->>Plugins : 相同插件链
Hooks-->>Components : 相同组件映射
Hooks-->>Content : 输出 HTML
```

**图示来源**
- [markdown-renderer.tsx:140-167](file://apps/web/components/markdown/markdown-renderer.tsx#L140-L167)
- [editor-markdown-preview.tsx:133-165](file://apps/web/components/editor/markdown-preview.tsx#L133-L165)
- [rehype-mermaid-block.ts:53-57](file://apps/web/lib/rehype-mermaid-block.ts#L53-L57)
- [globals.css:1059-1071](file://apps/web/app/globals.css#L1059-L1071)

## 关键组件详解

### rehype 插件链与执行顺序

插件链不是随意排列的，顺序决定数据形态。当前顺序为：

1. 代码语言归一化。
2. Mermaid 节点改写。
3. 换行标签归一化。
4. 标题 slug。
5. 语法高亮。

```mermaid
flowchart TD
Start["开始处理 hast"] --> Lang["代码语言类名小写归一化"]
Lang --> Mermaid{"是否命中 language-mermaid"}
Mermaid --> |是| Rewrite["把 pre 改写为 mermaid-block<br/>源码放入 text 子节点"]
Mermaid --> |否| Breaks["换行标签归一化"]
Rewrite --> Breaks
Breaks --> Slug["生成标题 id"]
Slug --> Pretty["shiki 语法高亮"]
Pretty --> End["输出最终节点树"]
```

**图示来源**
- [rehype-normalize-code-lang.ts:1-61](file://apps/web/lib/rehype-normalize-code-lang.ts#L1-L61)
- [rehype-mermaid-block.ts:1-57](file://apps/web/lib/rehype-mermaid-block.ts#L1-L57)
- [rehype-normalize-breaks.ts:1-40](file://apps/web/lib/rehype-normalize-breaks.ts#L1-L40)
- [markdown-renderer.tsx:151-160](file://apps/web/components/markdown/markdown-renderer.tsx#L151-L160)

**章节来源**
- [rehype-normalize-code-lang.ts:1-61](file://apps/web/lib/rehype-normalize-code-lang.ts#L1-L61)
- [rehype-mermaid-block.ts:1-57](file://apps/web/lib/rehype-mermaid-block.ts#L1-L57)
- [rehype-normalize-breaks.ts:1-40](file://apps/web/lib/rehype-normalize-breaks.ts#L1-L40)

### Mermaid 解析与全屏交互

Mermaid 组件的生命周期可以拆成四个阶段：源码收集、按需加载、解析渲染、全屏交互。

```mermaid
stateDiagram-v2
[*] --> 等待源码
等待源码 --> 加载中 : "source 非空"
加载中 --> 已渲染 : "mermaid.render 成功"
加载中 --> 解析失败 : "抛出异常"
已渲染 --> 全屏预览 : "点击触发"
全屏预览 --> 已渲染 : "关闭对话框"
解析失败 --> 源码回退 : "显示错误提示与原始源码"
源码回退 --> 等待源码 : "source 变化"
已渲染 --> 等待源码 : "source 变化"
```

**图示来源**
- [mermaid-block.tsx:64-125](file://apps/web/components/markdown/mermaid-block.tsx#L64-L125)
- [mermaid-block.tsx:127-275](file://apps/web/components/markdown/mermaid-block.tsx#L127-L275)

**章节来源**
- [mermaid-block.tsx:22-41](file://apps/web/components/markdown/mermaid-block.tsx#L22-L41)
- [mermaid-block.tsx:64-125](file://apps/web/components/markdown/mermaid-block.tsx#L64-L125)
- [mermaid-block.tsx:127-275](file://apps/web/components/markdown/mermaid-block.tsx#L127-L275)

### 代码复制流程

代码复制是一个典型的客户端交互流程，包含引用获取、文本提取、剪贴板写入与状态反馈。

```mermaid
flowchart TD
Click["点击复制按钮"] --> GetPre["获取 pre 引用"]
GetPre --> Extract["读取 innerText"]
Extract --> Trim{"去除空白后是否为空"}
Trim --> |是| Stop["直接返回"]
Trim --> |否| Clipboard["调用剪贴板写入"]
Clipboard --> Success{"写入成功"}
Success --> |是| ShowCheck["显示勾选图标"]
Success --> |否| Silent["静默忽略"]
ShowCheck --> Timer["1600 毫秒后恢复"]
Timer --> Idle["回到初始状态"]
Silent --> Idle
```

**图示来源**
- [code-block.tsx:18-59](file://apps/web/components/markdown/code-block.tsx#L18-L59)

**章节来源**
- [code-block.tsx:1-60](file://apps/web/components/markdown/code-block.tsx#L1-L60)

### 组件映射表

`components` 表是 hast 节点到 React 组件的桥梁。当前映射包括：

| hast 节点 | 映射组件 | 行为说明 |
|---|---|---|
| `mermaid-block` | `MermaidBlock` | 解析 mermaid 源码并渲染图表 |
| `pre` | `CodeBlock` | 包裹代码块并添加复制按钮 |
| `a` | 内置函数 | 内部链接用 Next Link，外部链接加安全属性 |
| `img` | 内置函数 | 校验 src，添加懒加载与尺寸约束 |
| `table` | 内置函数 | 添加无障碍标签 |
| `h1`–`h4` | 内置函数 | 附加标题锚点 |

**章节来源**
- [markdown-renderer.tsx:45-131](file://apps/web/components/markdown/markdown-renderer.tsx#L45-L131)
- [editor-markdown-preview.tsx:41-127](file://apps/web/components/editor/markdown-preview.tsx#L41-L127)

### prose-maple 宽度变体

Tailwind Typography 插件会为 `.prose-maple` 注入默认 `max-width: 44rem`，适合编辑器与预览场景。项目在此基础上扩展出三种宽度变体，均通过双类名提升特异性，覆盖插件自身规则：

| 类名组合 | max-width | 适用场景 |
|---|---|---|
| `.prose-maple` | `44rem` | 编辑器、设置页预览、嵌入式短文本 |
| `.prose-maple.prose-wide` | `54rem` | 文章详情页正文 |
| `.prose-maple.prose-full` | `none` | 个人主页「关于我」等嵌在 `max-w-page = 86rem` 容器中的正文 |
| `.prose-maple.prose-journal` | `none` | 每日记录工作日志卡片，字号与间距进一步收紧 |

其中 `.prose-full` 是本次更新的重点：它让「关于我」段落与同页的公开空间卡片、文章列表保持左右对齐，不再出现右侧留白。

**章节来源**
- [globals.css:1059-1071](file://apps/web/app/globals.css#L1059-L1071)
- [profile-page.tsx:283-295](file://apps/web/app/u/[username]/page.tsx#L283-L295)

## 依赖关系分析

```mermaid
graph LR
Renderer["markdown-renderer.tsx"] --> MermaidBlock["mermaid-block.tsx"]
Renderer --> CodeBlock["code-block.tsx"]
Renderer --> RehypeMermaid["rehype-mermaid-block.ts"]
Renderer --> RehypeBreaks["rehype-normalize-breaks.ts"]
Renderer --> RehypeLang["rehype-normalize-code-lang.ts"]
EditorPreview["editor-markdown-preview.tsx"] --> MermaidBlock
EditorPreview --> CodeBlock
EditorPreview --> RehypeMermaid
EditorPreview --> RehypeBreaks
EditorPreview --> RehypeLang
SettingsPreview["settings-markdown-preview.tsx"] --> MermaidBlock
SettingsPreview --> CodeBlock
SettingsPreview --> RehypeMermaid
SettingsPreview --> RehypeBreaks
SettingsPreview --> RehypeLang
ProfilePage["u/[username]/page.tsx"] --> Renderer
Renderer --> GlobalStyles["globals.css<br/>.prose-maple/.prose-full"]
MermaidBlock --> Theme["theme.ts"]
MermaidBlock --> Dialog["ui/dialog.tsx"]
MermaidBlock --> Button["ui/button.tsx"]
```

**图示来源**
- [markdown-renderer.tsx:1-167](file://apps/web/components/markdown/markdown-renderer.tsx#L1-L167)
- [editor-markdown-preview.tsx:1-165](file://apps/web/components/editor/markdown-preview.tsx#L1-L165)
- [settings-markdown-preview.tsx:1-39](file://apps/web/components/settings/markdown-preview.tsx#L1-L39)
- [mermaid-block.tsx:1-275](file://apps/web/components/markdown/mermaid-block.tsx#L1-L275)
- [profile-page.tsx:283-295](file://apps/web/app/u/[username]/page.tsx#L283-L295)
- [globals.css:1059-1071](file://apps/web/app/globals.css#L1059-L1071)

### 耦合与内聚

- **高内聚**：每个 rehype 插件只做一件事，职责清晰。
- **低耦合**：插件只操作 hast 树，不关心 React 组件；组件只消费 hast 节点，不关心解析细节。
- **共享契约**：`mermaid-block` 作为虚拟节点名称，是 lib 层与组件层的隐式契约。
- **重复风险**：三处预览/渲染都维护了相同的 pretty-code 配置与 components 表，存在轻微重复。若未来要新增链接策略或图片策略，需要同步三处。
- **样式扩展点**：`.prose-maple` 及其宽度变体集中定义在 `globals.css`，新增正文宽度需求时只需追加双类名规则，无需改动渲染逻辑。

**章节来源**
- [markdown-renderer.tsx:1-167](file://apps/web/components/markdown/markdown-renderer.tsx#L1-L167)
- [editor-markdown-preview.tsx:1-165](file://apps/web/components/editor/markdown-preview.tsx#L1-L165)
- [settings-markdown-preview.tsx:1-39](file://apps/web/components/settings/markdown-preview.tsx#L1-L39)
- [globals.css:1059-1071](file://apps/web/app/globals.css#L1059-L1071)

## 性能与体积考量

### Mermaid 按需加载

Mermaid 体积较大，组件使用模块级延迟加载，只有首次遇到 mermaid 代码块时才 `import("mermaid")`。这带来两个好处：

- 页面没有图表时，Mermaid 不参与首屏 bundle。
- 多个 mermaid 块共享同一个加载 Promise，避免重复下载。

### 主题变更重渲染

主题通过 `MutationObserver` 监听 `html` 的 class 与 `data-theme` 属性。每次变化都会重新解析 mermaid，这是必要的，但要注意：

- 频繁切换主题会产生多次解析开销。
- 组件卸载时会取消异步任务并断开 observer，避免内存泄漏。

### 代码复制无阻塞

复制逻辑在事件回调中执行，失败时静默忽略，不会抛错打断用户。定时器在组件卸载时清理，避免悬挂 timer。

### 建议优化方向

- 如果站点大量使用 mermaid，可考虑预加载或按路由拆分。
- 如果预览输入频率很高，可考虑对 mermaid 源码做防抖后再解析。
- 如果三处组件表长期一致，可抽取公共配置对象，降低重复维护成本。
- 如果未来新增更多正文宽度变体，可考虑把 `.prose-wide`、`.prose-full`、`.prose-journal` 抽象为统一的 prose 配置，减少散落的 CSS 规则。

[本节为通用性能建议，不直接分析具体文件，故不提供章节来源]

## 故障排查

### 代码块没有语法高亮

常见原因是语言标注大小写不一致。shiki 的语言表全是小写，而 Markdown 围栏中的语言名原样进入 `language-XXX` 类名。当前实现已通过 `rehypeNormalizeCodeLang` 把语言名统一小写，因此：

- 检查是否仍在使用旧版渲染管线。
- 确认插件链中包含 `rehypeNormalizeCodeLang`。
- 确认该插件排在 `rehypePrettyCode` 之前。

**章节来源**
- [rehype-normalize-code-lang.ts:1-61](file://apps/web/lib/rehype-normalize-code-lang.ts#L1-L61)
- [markdown-renderer.tsx:151-160](file://apps/web/components/markdown/markdown-renderer.tsx#L151-L160)

### mermaid 源码被拆成 span

如果 mermaid 源码变成一堆 span，说明 `rehypeMermaidBlock` 没有排在 `rehypePrettyCode` 之前。shiki 会先处理代码块，导致源码被拆解。

**章节来源**
- [rehype-mermaid-block.ts:1-10](file://apps/web/lib/rehype-mermaid-block.ts#L1-L10)
- [markdown-renderer.tsx:151-160](file://apps/web/components/markdown/markdown-renderer.tsx#L151-L160)

### 正文出现字面量 `</br>`

如果正文中出现 `</br>` 字面量，说明原始 HTML 没有被正确渲染。当前 `rehypeNormalizeBreaks` 只针对无害的换行标签，把 raw 节点替换为真实 `br` 元素，不引入 `rehype-raw`，避免任意 HTML 注入。

**章节来源**
- [rehype-normalize-breaks.ts:1-40](file://apps/web/lib/rehype-normalize-breaks.ts#L1-L40)

### Mermaid 解析失败

解析失败时组件会：

- 设置失败状态。
- 显示错误提示。
- 显示原始源码。
- 清理 mermaid 可能留下的错误占位节点。

排查时可关注浏览器控制台是否有 mermaid 报错，以及 mermaid 初始化参数是否正确。

**章节来源**
- [mermaid-block.tsx:82-125](file://apps/web/components/markdown/mermaid-block.tsx#L82-L125)
- [mermaid-block.tsx:263-275](file://apps/web/components/markdown/mermaid-block.tsx#L263-L275)

### 复制按钮无效

复制失败通常来自非安全上下文或缺少剪贴板权限。当前实现捕获异常并静默忽略，因此不会弹窗打扰用户。排查时应确认页面是否通过 https 或 localhost 访问，以及浏览器是否允许剪贴板权限。

**章节来源**
- [code-block.tsx:30-41](file://apps/web/components/markdown/code-block.tsx#L30-L41)

### 「关于我」正文未铺满

如果个人主页「关于我」段落仍然偏窄，请确认：

- `MarkdownRenderer` 是否传入了 `className="prose-full"`。
- 全局样式中 `.prose-maple.prose-full` 是否生效，且未被其他更高特异性的规则覆盖。
- 外层容器是否使用了 `max-w-page`（`86rem`），否则铺满效果不明显。

**章节来源**
- [profile-page.tsx:283-295](file://apps/web/app/u/[username]/page.tsx#L283-L295)
- [globals.css:1059-1071](file://apps/web/app/globals.css#L1059-L1071)

## 结论

这套 Markdown 渲染增强方案以「插件链 + 组件映射 + CSS 宽度变体」为核心，实现了阅读页、写作页预览、设置页预览三处共享同一渲染行为的目标，并通过 `.prose-wide`、`.prose-full`、`.prose-journal` 三类变体覆盖不同容器的正文宽度需求。其优势在于：

- 插件职责单一，顺序明确，便于理解与维护。
- 自定义节点通过 hast 改写与 components 表映射，扩展成本低。
- Mermaid 按需加载、失败回退源码，兼顾体积与健壮性。
- 代码块统一提供复制能力，提升可读性。
- prose-maple 宽度变体集中管理，新增布局需求时无需改动渲染逻辑。

需要注意的风险是：三处渲染器各自维护 pretty-code 配置与 components 表，存在重复。若未来链接策略、图片策略或表格策略发生变化，需要同步更新多处。建议在后续迭代中抽取公共配置对象，进一步降低重复与漂移风险。

[本节为总结性内容，不直接分析具体文件，故不提供章节来源]
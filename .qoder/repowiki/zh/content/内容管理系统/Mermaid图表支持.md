基于我对代码的分析，我现在了解了具体的变更内容。让我更新文档以反映这些增强功能：

# Mermaid图表支持

<cite>
**本文引用的文件**   
- [mermaid-block.tsx](file://apps/web/components/markdown/mermaid-block.tsx)
- [rehype-mermaid-block.ts](file://apps/web/lib/rehype-mermaid-block.ts)
- [markdown-preview.tsx](file://apps/web/components/editor/markdown-preview.tsx)
- [markdown-renderer.tsx](file://apps/web/components/markdown/markdown-renderer.tsx)
- [settings-markdown-preview.tsx](file://apps/web/components/settings/markdown-preview.tsx)
- [globals.css](file://apps/web/app/globals.css)
</cite>

## 更新摘要
**变更内容**   
- 增强了全屏预览功能，添加了缩放控制（50%-300%）和拖拽平移导航
- 新增了完整的CSS样式系统，支持响应式设计和交互反馈
- 实现了专业的用户界面，包括工具栏、状态指示器和无障碍支持
- 优化了性能，使用Pointer Events实现流畅的拖拽体验

## 目录
1. [简介](#简介)
2. [项目结构](#项目结构)
3. [核心组件](#核心组件)
4. [架构总览](#架构总览)
5. [详细组件分析](#详细组件分析)
6. [全屏预览功能](#全屏预览功能)
7. [依赖关系分析](#依赖关系分析)
8. [性能考量](#性能考量)
9. [故障排查指南](#故障排查指南)
10. [结论](#结论)

## 简介
本仓库在前端实现了 Markdown 中 Mermaid 图表的完整支持。整体方案由"服务端/客户端 Markdown 渲染管线"与"Mermaid 代码块识别、转换与渲染器"两部分组成：
- rehype 插件负责在 Markdown 解析阶段，把 ```mermaid
代码块转换为自定义节点；
- 客户端 React 组件负责按需加载 mermaid 库、生成 SVG、处理主题切换、全屏预览、缩放与拖拽平移；
- 编辑预览与阅读页共用同一套渲染管线，保证所见即所得。
该实现强调：
- SSR 首帧直接展示源码，避免水合错位；
- 通过动态 import 延迟加载体积较大的 mermaid 包；
- 以 DOM 主题类名作为唯一事实来源，自动跟随明暗主题；
- 解析失败时优雅降级为源码展示；
- **新增**：专业级全屏预览，支持缩放控制、拖拽平移和响应式设计。
## 项目结构
Mermaid 相关能力集中在 Web 应用的前端模块中，主要涉及以下文件：
- rehype 插件：`apps/web/lib/rehype-mermaid-block.ts`
- 客户端渲染器：`apps/web/components/markdown/mermaid-block.tsx`
- 编辑预览入口：`apps/web/components/editor/markdown-preview.tsx`
- 阅读页渲染器：`apps/web/components/markdown/markdown-renderer.tsx`
- 设置页预览：`apps/web/components/settings/markdown-preview.tsx`
- 全局样式：`apps/web/app/globals.css`
```mermaid
graph TB
    subgraph "Markdown 渲染管线"
        A["rehypeMermaidBlock<br/>识别并转换 mermaid 代码块"]
        B["rehypePrettyCode<br/>代码高亮（需排在 mermaid 之后）"]
        C["react-markdown<br/>构建 AST 并调用 components 表"]
    end

    subgraph "Mermaid 渲染器"
        D["MermaidBlock<br/>客户端组件"]
        E["mermaid 库<br/>按需动态加载"]
        F["全屏预览系统<br/>缩放+拖拽+响应式"]
    end

    subgraph "使用方"
        G["编辑预览<br/>MarkdownPreview"]
        H["阅读页<br/>MarkdownRenderer"]
        I["设置页预览"]
    end

    G --> A
    H --> A
    I --> A
    A --> C
    C --> B
    C --> D
    D --> E
    D --> F
```

**图示来源**
- [rehype-mermaid-block.ts:1-57](file://apps/web/lib/rehype-mermaid-block.ts#L1-L57)
- [markdown-preview.tsx:127-152](file://apps/web/components/editor/markdown-preview.tsx#L127-L152)
- [markdown-renderer.tsx:140-150](file://apps/web/components/markdown/markdown-renderer.tsx#L140-L150)
- [mermaid-block.tsx:22-41](file://apps/web/components/markdown/mermaid-block.tsx#L22-L41)

**章节来源**
- [rehype-mermaid-block.ts:1-57](file://apps/web/lib/rehype-mermaid-block.ts#L1-L57)
- [markdown-preview.tsx:1-153](file://apps/web/components/editor/markdown-preview.tsx#L1-L153)
- [markdown-renderer.tsx:1-155](file://apps/web/components/markdown/markdown-renderer.tsx#L1-L155)
- [mermaid-block.tsx:1-275](file://apps/web/components/markdown/mermaid-block.tsx#L1-L275)
- [globals.css:1103-1210](file://apps/web/app/globals.css#L1103-L1210)

## 核心组件
- rehype 插件 `rehypeMermaidBlock`
  - 作用：遍历 hast 树，定位 `pre > code.language-mermaid`，将节点标签改写为 `mermaid-block`，并把源码放入唯一的 text 子节点。
  - 关键点：必须排在 `rehype-pretty-code` 之前，否则 shiki 会先拆分代码导致无法拿到原文。
- 客户端组件 `MermaidBlock`
  - 作用：接收源码字符串，按需加载 mermaid，初始化后渲染 SVG；提供全屏预览、缩放（50%-300%）、拖拽平移；主题跟随 DOM 变化自动重渲染；失败时回退到源码展示。
  - 关键点：动态 import、MutationObserver 监听主题变化、全局唯一 id、严格安全级别、Pointer Events 拖拽。

**章节来源**
- [rehype-mermaid-block.ts:1-57](file://apps/web/lib/rehype-mermaid-block.ts#L1-L57)
- [mermaid-block.tsx:22-125](file://apps/web/components/markdown/mermaid-block.tsx#L22-L125)

## 架构总览
下图展示了从 Markdown 内容到最终 SVG 的端到端流程，以及编辑预览与阅读页如何复用同一套管线。

```mermaid
sequenceDiagram
participant U as "用户"
participant P as "MarkdownPreview / MarkdownRenderer"
participant R as "react-markdown"
participant H as "rehypeMermaidBlock"
participant C as "components 表"
participant M as "MermaidBlock"
participant L as "mermaid 库"
U->>P : 输入 Markdown 文本
P->>R : 传入 remark/rehype 插件链
R->>H : 遍历 AST，识别 mermaid 代码块
H-->>R : 改写为 mermaid-block 节点含源码
R->>C : 根据 tagName 查找组件
C-->>M : 渲染 MermaidBlock(children=源码)
M->>L : 动态 import 并 initialize()
M->>L : render(id, source)
L-->>M : 返回 SVG 字符串
M-->>U : 内联 SVG + 点击打开全屏预览
```

**图示来源**
- [markdown-preview.tsx:127-152](file://apps/web/components/editor/markdown-preview.tsx#L127-L152)
- [markdown-renderer.tsx:140-150](file://apps/web/components/markdown/markdown-renderer.tsx#L140-L150)
- [rehype-mermaid-block.ts:37-57](file://apps/web/lib/rehype-mermaid-block.ts#L37-L57)
- [mermaid-block.tsx:82-125](file://apps/web/components/markdown/mermaid-block.tsx#L82-L125)

## 详细组件分析

### rehype 插件：rehypeMermaidBlock
- 职责
  - 递归遍历 AST，定位 `pre` 的唯一子元素为 `code` 且包含 `language-mermaid` 类的节点；
  - 提取纯文本源码，去除末尾换行；
  - 原地改写 `tagName` 为 `mermaid-block`，清空 properties，并将源码写入唯一 text 子节点；
  - 确保在 `rehype-pretty-code` 之前执行，避免被语法高亮插件提前改写。
- 复杂度
  - 时间复杂度 O(N)，N 为 AST 节点数；
  - 空间复杂度 O(D)，D 为最大嵌套深度。
- 错误处理
  - 未命中条件时跳过；
  - 不抛出异常，保持 AST 其他部分不变。

```mermaid
flowchart TD
Start(["进入 visit(node)"]) --> CheckChildren{"node 有 children?"}
CheckChildren --> |否| End(["结束"])
CheckChildren --> |是| FindPre["查找 pre 且仅有一个 code 子元素"]
FindPre --> HasLang{"code.className 包含 language-mermaid?"}
HasLang --> |否| Recurse["递归遍历子节点"] --> End
HasLang --> |是| Extract["提取纯文本源码并去除末尾换行"]
Extract --> Rewrite["改写 tagName 为 mermaid-block<br/>清空 properties<br/>写入唯一 text 子节点"]
Rewrite --> End
```

**图示来源**
- [rehype-mermaid-block.ts:14-57](file://apps/web/lib/rehype-mermaid-block.ts#L14-L57)

**章节来源**
- [rehype-mermaid-block.ts:1-57](file://apps/web/lib/rehype-mermaid-block.ts#L1-L57)

### 客户端组件：MermaidBlock
- 职责
  - 从 children 中提取源码字符串；
  - 动态加载 mermaid 库，初始化配置（严格安全级别、字体继承、主题）；
  - 生成唯一 id 并调用 render，得到 SVG；
  - 监听 DOM 主题变化，自动重新渲染；
  - 提供全屏预览对话框，支持缩放（50%–300%）、拖拽平移、恢复默认；
  - 解析失败或无源码时回退为源码展示。
- 关键设计
  - 动态 import：避免没有图表的页面引入大体积库；
  - MutationObserver：订阅 `<html>` 的 class 和 data-theme 变化；
  - 全局自增 id：满足 mermaid.render 的全局唯一性要求；
  - 严格安全级别：输出经过净化，降低 XSS 风险；
  - Pointer Events：实现流畅的拖拽平移体验。
- 交互状态
  - svg：渲染结果；
  - failed：是否解析失败；
  - open：全屏预览开关；
  - zoom：缩放比例（50–300）。

```mermaid
classDiagram
class MermaidBlock {
+children : ReactNode
-svg : string|null
-failed : boolean
-open : boolean
-zoom : number
+renderDiagram() : Promise<void>
+changeOpen(next : boolean) : void
+clampZoom(value : number) : number
+startDrag(event) : void
+moveDrag(event) : void
+endDrag(event) : void
}
class ThemeReader {
+readDomTheme() : { resolved : "dark"|"default" }
}
class MermaidApi {
+initialize(config) : void
+render(id, source) : { svg : string }
}
MermaidBlock --> ThemeReader : "读取 DOM 主题"
MermaidBlock --> MermaidApi : "动态加载并调用"
```

**图示来源**
- [mermaid-block.tsx:34-41](file://apps/web/components/markdown/mermaid-block.tsx#L34-L41)
- [mermaid-block.tsx:64-125](file://apps/web/components/markdown/mermaid-block.tsx#L64-L125)
- [mermaid-block.tsx:129-167](file://apps/web/components/markdown/mermaid-block.tsx#L129-L167)

**章节来源**
- [mermaid-block.tsx:1-275](file://apps/web/components/markdown/mermaid-block.tsx#L1-L275)

### 集成点：编辑预览与阅读页
- 编辑预览 `MarkdownPreview`
  - 使用 react-markdown 的 `MarkdownHooks`；
  - 注册 `rehypeMermaidBlock`、`rehypeSlug`、`rehype-pretty-code`；
  - 在 components 表中映射 `mermaid-block` 到 `MermaidBlock`。
- 阅读页 `MarkdownRenderer`
  - 与编辑预览保持一致的 rehype 插件顺序；
  - 同样在 components 表中注册 `mermaid-block`。
- 设置页预览
  - 复用 `rehypeMermaidBlock`，确保设置中的 Markdown 也能渲染 Mermaid。

```mermaid
graph LR
EP["编辑预览<br/>MarkdownPreview"] --> RP["阅读页<br/>MarkdownRenderer"]
EP --> SP["设置页预览"]
EP --> RH["rehypeMermaidBlock"]
RP --> RH
SP --> RH
RH --> CM["components 表<br/>mermaid-block -> MermaidBlock"]
CM --> MB["MermaidBlock"]
```

**图示来源**
- [markdown-preview.tsx:127-152](file://apps/web/components/editor/markdown-preview.tsx#L127-L152)
- [markdown-renderer.tsx:140-150](file://apps/web/components/markdown/markdown-renderer.tsx#L140-L150)
- [settings-markdown-preview.tsx:1-40](file://apps/web/components/settings/markdown-preview.tsx#L1-L40)

**章节来源**
- [markdown-preview.tsx:1-153](file://apps/web/components/editor/markdown-preview.tsx#L1-L153)
- [markdown-renderer.tsx:1-155](file://apps/web/components/markdown/markdown-renderer.tsx#L1-L155)
- [settings-markdown-preview.tsx:1-67](file://apps/web/components/settings/markdown-preview.tsx#L1-L67)

## 全屏预览功能

### 功能特性
全屏预览功能提供了专业的图表查看体验，包含以下核心特性：

- **缩放控制**：支持 50%-300% 范围内的精确缩放，步长为 25%
- **拖拽平移**：鼠标左键按住拖拽实现平滑平移，触摸设备使用原生滚动
- **响应式设计**：适配不同屏幕尺寸，移动端优化显示效果
- **工具栏界面**：包含缩小、放大、恢复、关闭按钮
- **状态指示**：实时显示当前缩放百分比
- **无障碍支持**：完整的 ARIA 属性和键盘导航支持

### 技术实现
- **Pointer Events API**：用于实现流畅的拖拽体验，区分鼠标和触摸设备
- **CSS Transform**：通过容器宽度百分比实现缩放，避免重排开销
- **状态管理**：React useState 管理缩放比例和预览状态
- **事件处理**：onPointerDown/Move/Up/Cancel 实现完整的拖拽生命周期

### 用户界面
全屏预览采用现代化的对话框设计：
- 顶部工具栏显示标题和操作按钮
- 主内容区域支持滚动和平移
- 悬停提示显示"查看大图"操作指引
- 深色/浅色主题自适应

```mermaid
stateDiagram-v2
[*] --> 初始状态
初始状态 --> 加载中 : 开始渲染
加载中 --> 渲染成功 : 渲染完成
加载中 --> 渲染失败 : 解析错误
渲染成功 --> 预览模式 : 点击触发
渲染失败 --> 源码显示 : 降级处理
预览模式 --> 缩放控制 : 调整缩放
缩放控制 --> 拖拽平移 : 按住拖拽
拖拽平移 --> 缩放控制 : 释放鼠标
缩放控制 --> 预览模式 : 关闭预览
```

**图示来源**
- [mermaid-block.tsx:129-167](file://apps/web/components/markdown/mermaid-block.tsx#L129-L167)
- [mermaid-block.tsx:194-258](file://apps/web/components/markdown/mermaid-block.tsx#L194-L258)

**章节来源**
- [mermaid-block.tsx:127-258](file://apps/web/components/markdown/mermaid-block.tsx#L127-L258)
- [globals.css:1103-1210](file://apps/web/app/globals.css#L1103-L1210)

## 依赖关系分析
- 外部依赖
  - mermaid：按需动态加载，仅在存在 mermaid 代码块时引入；
  - lucide-react：全屏预览工具栏图标（Maximize2Icon、RotateCcwIcon、XIcon、ZoomInIcon、ZoomOutIcon）；
  - react-markdown：AST 构建与组件映射；
  - rehype-pretty-code：代码高亮（必须在 mermaid 转换之后执行）。
- 内部依赖
  - `lib/theme.ts`：读取 DOM 主题，作为主题唯一事实来源；
  - UI 组件：Button、Dialog 等用于全屏预览交互。

```mermaid
graph TB
MB["MermaidBlock"] --> MD["mermaid 库"]
MB --> TH["theme.readDomTheme"]
MB --> UI["UI 组件<br/>Button/Dialog"]
MB --> ICONS["lucide-react<br/>图标组件"]
RH["rehypeMermaidBlock"] --> RM["react-markdown"]
RM --> RPC["rehype-pretty-code"]
```

**图示来源**
- [mermaid-block.tsx:34-41](file://apps/web/components/markdown/mermaid-block.tsx#L34-L41)
- [markdown-preview.tsx:127-152](file://apps/web/components/editor/markdown-preview.tsx#L127-L152)
- [rehype-mermaid-block.ts:1-57](file://apps/web/lib/rehype-mermaid-block.ts#L1-L57)

**章节来源**
- [mermaid-block.tsx:1-275](file://apps/web/components/markdown/mermaid-block.tsx#L1-L275)
- [markdown-preview.tsx:1-153](file://apps/web/components/editor/markdown-preview.tsx#L1-L153)
- [rehype-mermaid-block.ts:1-57](file://apps/web/lib/rehype-mermaid-block.ts#L1-L57)

## 性能考量
- 动态加载
  - 通过 `import("mermaid")` 延迟加载，避免无图页面的 bundle 膨胀；
  - 模块级缓存 loader promise，避免重复请求。
- 渲染优化
  - 仅在源码变化时触发渲染；
  - 主题变化通过 MutationObserver 触发，避免轮询；
  - 全屏预览使用 CSS transform 缩放，减少重排；
  - Pointer Events 替代传统 mouse 事件，提升拖拽性能。
- 资源控制
  - 严格安全级别减少额外脚本注入；
  - 失败时清理 mermaid 可能残留的错误占位节点；
  - 响应式设计减少不必要的 DOM 操作。

[本节为通用指导，无需列出具体文件来源]

## 故障排查指南
- 图表未显示
  - 检查 rehype 插件顺序：`rehypeMermaidBlock` 必须排在 `rehype-pretty-code` 之前；
  - 确认代码块语言标记为 `mermaid`，且 className 包含 `language-mermaid`。
- 解析失败
  - 查看控制台是否有 mermaid 报错；
  - 组件会在失败时显示源码提示，便于定位语法问题；
  - 清理 mermaid 可能遗留的错误节点。
- 主题不跟随
  - 确认 DOM 根节点存在 `.dark` 或 `data-theme` 属性变化；
  - 组件通过 MutationObserver 监听这些属性，若未生效请检查主题切换逻辑是否正确更新 DOM。
- 全屏预览异常
  - 缩放范围限制在 50%–300%，超出会被钳制；
  - 拖拽仅在鼠标左键下生效，触摸设备使用原生滚动；
  - 检查 Pointer Events 兼容性，确保现代浏览器支持。
- 样式问题
  - 确认全局 CSS 已正确加载；
  - 检查 `.prose-maple` 容器类是否存在；
  - 验证主题变量（如 `--card`、`--border`）是否正确定义。

**章节来源**
- [rehype-mermaid-block.ts:1-57](file://apps/web/lib/rehype-mermaid-block.ts#L1-L57)
- [mermaid-block.tsx:82-125](file://apps/web/components/markdown/mermaid-block.tsx#L82-L125)
- [mermaid-block.tsx:129-167](file://apps/web/components/markdown/mermaid-block.tsx#L129-L167)
- [globals.css:1103-1210](file://apps/web/app/globals.css#L1103-L1210)

## 结论
该实现以 rehype 插件与客户端组件解耦的方式，提供了稳定、可维护的 Mermaid 图表支持。通过严格的插件顺序、动态加载、DOM 主题同步与优雅降级策略，既保证了 SSR 首帧一致性，又兼顾了运行时性能与用户体验。**新增的全屏预览功能**进一步提升了用户体验，提供了专业的图表查看能力，包括精确的缩放控制、流畅的拖拽平移和响应式设计。编辑预览与阅读页共享同一渲染管线，确保了所见即所得的一致性。

[本节为总结性内容，无需列出具体文件来源]
# Mermaid图表支持

<cite>
**本文引用的文件**   
- [mermaid-block.tsx](file://apps/web/components/markdown/mermaid-block.tsx)
- [rehype-mermaid-block.ts](file://apps/web/lib/rehype-mermaid-block.ts)
- [rehype-normalize-code-lang.ts](file://apps/web/lib/rehype-normalize-code-lang.ts)
- [rehype-normalize-breaks.ts](file://apps/web/lib/rehype-normalize-breaks.ts)
- [markdown-preview.tsx](file://apps/web/components/editor/markdown-preview.tsx)
- [markdown-renderer.tsx](file://apps/web/components/markdown/markdown-renderer.tsx)
- [settings-markdown-preview.tsx](file://apps/web/components/settings/markdown-preview.tsx)
- [globals.css](file://apps/web/app/globals.css)
</cite>

## 更新摘要
**变更内容**   
- **新增**代码语言标准化处理：`rehypeNormalizeCodeLang` 插件确保所有代码块语言标记统一为小写，解决大小写不一致导致的语法高亮失效问题
- **新增**换行标签规范化处理：`rehypeNormalizeBreaks` 插件将残留的 `<br>` / `<br/>` / `</br>` 标签统一转换为标准换行元素
- **增强**Markdown渲染管道一致性：三个核心rehype插件按严格顺序执行，确保与整体Markdown渲染管道的一致性
- **优化**插件执行顺序：`rehypeNormalizeCodeLang` → `rehypeMermaidBlock` → `rehypeNormalizeBreaks` → `rehypeSlug` → `rehypePrettyCode`

## 目录
1. [简介](#简介)
2. [项目结构](#项目结构)
3. [核心组件](#核心组件)
4. [架构总览](#架构总览)
5. [详细组件分析](#详细组件分析)
6. [依赖关系分析](#依赖关系分析)
7. [性能考量](#性能考量)
8. [故障排查指南](#故障排查指南)
9. [结论](#结论)

## 简介
本仓库在前端实现了 Markdown 中 Mermaid 图表的完整支持。整体方案由"服务端/客户端 Markdown 渲染管线"与"Mermaid 代码块识别、转换与渲染器"两部分组成：
- rehype 插件链负责在 Markdown 解析阶段，先进行代码语言标准化和换行标签规范化，再把 ```mermaid
代码块转换为自定义节点；
- 客户端 React 组件负责按需加载 mermaid 库、生成 SVG、处理主题切换、全屏预览、缩放与拖拽平移；
- 编辑预览与阅读页共用同一套渲染管线，保证所见即所得。
该实现强调：
- SSR 首帧直接展示源码，避免水合错位；
- 通过动态 import 延迟加载体积较大的 mermaid 包；
- 以 DOM 主题类名作为唯一事实来源，自动跟随明暗主题；
- 解析失败时优雅降级为源码展示；
- **新增**完整的全屏预览功能，支持缩放控制(50%-300%)、鼠标拖拽平移、重置按钮等高级交互特性；
- **增强**安全性，使用严格安全级别防止DOM污染攻击；
- **新增**代码语言标准化和换行标签规范化处理，确保与整体Markdown渲染管道的一致性。
## 项目结构
Mermaid 相关能力集中在 Web 应用的前端模块中，主要涉及以下文件：
- rehype 插件：`apps/web/lib/rehype-mermaid-block.ts`
- 代码语言标准化：`apps/web/lib/rehype-normalize-code-lang.ts`
- 换行标签规范化：`apps/web/lib/rehype-normalize-breaks.ts`
- 客户端渲染器：`apps/web/components/markdown/mermaid-block.tsx`
- 编辑预览入口：`apps/web/components/editor/markdown-preview.tsx`
- 阅读页渲染器：`apps/web/components/markdown/markdown-renderer.tsx`
- 设置页预览：`apps/web/components/settings/markdown-preview.tsx`
- 全局样式：`apps/web/app/globals.css`
```mermaid
graph TB
    subgraph "Markdown 渲染管线"
        A["rehypeNormalizeCodeLang<br/>代码语言标准化"]
        B["rehypeMermaidBlock<br/>识别并转换 mermaid 代码块"]
        C["rehypeNormalizeBreaks<br/>换行标签规范化"]
        D["rehypeSlug<br/>标题锚点生成"]
        E["rehypePrettyCode<br/>代码高亮（需排在 mermaid 之后）"]
        F["react-markdown<br/>构建 AST 并调用 components 表"]
    end

    subgraph "Mermaid 渲染器"
        G["MermaidBlock<br/>客户端组件"]
        H["mermaid 库<br/>按需动态加载"]
        I["全屏预览对话框<br/>缩放控制 + 拖拽平移"]
    end

    subgraph "使用方"
        J["编辑预览<br/>MarkdownPreview"]
        K["阅读页<br/>MarkdownRenderer"]
        L["设置页预览"]
    end

    J --> A
    K --> A
    L --> A
    A --> B
    B --> C
    C --> D
    D --> E
    E --> F
    F --> G
    G --> H
    G --> I
```

**图示来源**
- [rehype-normalize-code-lang.ts:1-61](file://apps/web/lib/rehype-normalize-code-lang.ts#L1-L61)
- [rehype-mermaid-block.ts:1-57](file://apps/web/lib/rehype-mermaid-block.ts#L1-L57)
- [rehype-normalize-breaks.ts:1-40](file://apps/web/lib/rehype-normalize-breaks.ts#L1-L40)
- [markdown-preview.tsx:142-148](file://apps/web/components/editor/markdown-preview.tsx#L142-L148)
- [markdown-renderer.tsx:153-159](file://apps/web/components/markdown/markdown-renderer.tsx#L153-L159)

**章节来源**
- [rehype-normalize-code-lang.ts:1-61](file://apps/web/lib/rehype-normalize-code-lang.ts#L1-L61)
- [rehype-mermaid-block.ts:1-57](file://apps/web/lib/rehype-mermaid-block.ts#L1-L57)
- [rehype-normalize-breaks.ts:1-40](file://apps/web/lib/rehype-normalize-breaks.ts#L1-L40)
- [markdown-preview.tsx:1-165](file://apps/web/components/editor/markdown-preview.tsx#L1-L165)
- [markdown-renderer.tsx:1-167](file://apps/web/components/markdown/markdown-renderer.tsx#L1-L167)
- [settings-markdown-preview.tsx:1-102](file://apps/web/components/settings/markdown-preview.tsx#L1-L102)
- [mermaid-block.tsx:1-275](file://apps/web/components/markdown/mermaid-block.tsx#L1-L275)
- [globals.css:1103-1210](file://apps/web/app/globals.css#L1103-L1210)

## 核心组件
- rehype 插件链
  - `rehypeNormalizeCodeLang`：递归遍历AST，将所有 `language-XXX` 类名中的语言名统一为小写，解决大小写不一致导致的语法高亮失效问题
  - `rehypeMermaidBlock`：遍历 hast 树，定位 `pre > code.language-mermaid`，将节点标签改写为 `mermaid-block`，并把源码放入唯一的 text 子节点
  - `rehypeNormalizeBreaks`：将正文中残留的 `<br>` / `<br/>` / `</br>` 标签统一转换为标准换行元素
- 客户端组件 `MermaidBlock`
  - 作用：接收源码字符串，按需加载 mermaid，初始化后渲染 SVG；提供全屏预览、缩放、拖拽平移；主题跟随 DOM 变化自动重渲染；失败时回退到源码展示
  - 关键点：动态 import、MutationObserver 监听主题变化、全局唯一 id、严格安全级别、**新增**完整的全屏预览交互功能

**章节来源**
- [rehype-normalize-code-lang.ts:1-61](file://apps/web/lib/rehype-normalize-code-lang.ts#L1-L61)
- [rehype-mermaid-block.ts:1-57](file://apps/web/lib/rehype-mermaid-block.ts#L1-L57)
- [rehype-normalize-breaks.ts:1-40](file://apps/web/lib/rehype-normalize-breaks.ts#L1-L40)
- [mermaid-block.tsx:22-125](file://apps/web/components/markdown/mermaid-block.tsx#L22-L125)

## 架构总览
下图展示了从 Markdown 内容到最终 SVG 的端到端流程，以及编辑预览与阅读页如何复用同一套管线。

```mermaid
sequenceDiagram
participant U as "用户"
participant P as "MarkdownPreview / MarkdownRenderer"
participant R as "react-markdown"
participant NCL as "rehypeNormalizeCodeLang"
participant M as "rehypeMermaidBlock"
participant NB as "rehypeNormalizeBreaks"
participant S as "rehypeSlug"
participant PC as "rehypePrettyCode"
participant C as "components 表"
participant MB as "MermaidBlock"
participant L as "mermaid 库"
participant D as "全屏预览对话框"
U->>P : 输入 Markdown 文本
P->>R : 传入 remark/rehype 插件链
R->>NCL : 标准化代码语言标记
NCL-->>R : language-Python -> language-python
R->>M : 识别并转换 mermaid 代码块
M-->>R : 改写为 mermaid-block 节点含源码
R->>NB : 规范化换行标签
NB-->>R : </br> -> <br>
R->>S : 生成标题锚点
S-->>R : 添加 heading id
R->>PC : 代码高亮处理
PC-->>R : 语法着色
R->>C : 根据 tagName 查找组件
C-->>MB : 渲染 MermaidBlock(children=源码)
MB->>L : 动态 import 并 initialize()
MB->>L : render(id, source)
L-->>MB : 返回 SVG 字符串
MB-->>U : 内联 SVG + 点击打开全屏预览
U->>D : 点击图表触发全屏预览
D->>MB : 调用 changeOpen() 打开对话框
D->>MB : 缩放控制 (50%-300%)
D->>MB : 拖拽平移操作
```

**图示来源**
- [markdown-preview.tsx:142-148](file://apps/web/components/editor/markdown-preview.tsx#L142-L148)
- [markdown-renderer.tsx:153-159](file://apps/web/components/markdown/markdown-renderer.tsx#L153-L159)
- [rehype-normalize-code-lang.ts:28-44](file://apps/web/lib/rehype-normalize-code-lang.ts#L28-L44)
- [rehype-mermaid-block.ts:37-51](file://apps/web/lib/rehype-mermaid-block.ts#L37-L51)
- [rehype-normalize-breaks.ts:21-33](file://apps/web/lib/rehype-normalize-breaks.ts#L21-L33)
- [mermaid-block.tsx:82-125](file://apps/web/components/markdown/mermaid-block.tsx#L82-L125)
- [mermaid-block.tsx:129-258](file://apps/web/components/markdown/mermaid-block.tsx#L129-L258)

## 详细组件分析

### rehype 插件链：代码语言标准化
- 职责
  - 递归遍历AST，定位所有 `code` 元素；
  - 提取 `className` 数组中的 `language-XXX` 模式；
  - 将语言名统一转换为小写，如 `language-Python` → `language-python`；
  - 保持没有语言标注的代码块为纯文本（defaultLang: plaintext）。
- 关键设计
  - 正则匹配：`/^language-(.+)$/` 精确匹配语言类名；
  - 原地修改：只修改实际变化的类名，避免不必要的重新赋值；
  - 必须排在 `rehype-pretty-code` 之前，因为 pretty-code 从 className 读取语言；
  - 必须排在 `rehypeMermaidBlock` 之前，确保大写的 ```Mermaid 也能被识别成图表。
- 复杂度
  - 时间复杂度 O(N)，N 为AST节点数；
  - 空间复杂度 O(D)，D为最大嵌套深度。

```mermaid
flowchart TD
Start(["进入 visit(node)"]) --> CheckType{"node.type === 'element'?"}
CheckType --> |否| Recurse["递归遍历子节点"] --> End(["结束"])
CheckType --> |是| IsCode{"tagName === 'code'?"}
IsCode --> |否| Recurse
IsCode --> |是| GetClasses["获取 className 数组"]
GetClasses --> ProcessClass["处理每个 class"]
ProcessClass --> MatchLang{"匹配 language-XXX?"}
MatchLang --> |否| NextClass["处理下一个 class"] --> ProcessClass
MatchLang --> |是| ToLower["转换为小写"]
ToLower --> UpdateClass["更新 className"]
UpdateClass --> Done(["完成处理"])
```

**图示来源**
- [rehype-normalize-code-lang.ts:28-44](file://apps/web/lib/rehype-normalize-code-lang.ts#L28-L44)

**章节来源**
- [rehype-normalize-code-lang.ts:1-61](file://apps/web/lib/rehype-normalize-code-lang.ts#L1-L61)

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
- [rehype-mermaid-block.ts:37-51](file://apps/web/lib/rehype-mermaid-block.ts#L37-L51)

**章节来源**
- [rehype-mermaid-block.ts:1-57](file://apps/web/lib/rehype-mermaid-block.ts#L1-L57)

### rehype 插件：换行标签规范化
- 职责
  - 递归遍历AST，定位所有 `raw` 类型的节点；
  - 检查节点值是否匹配换行标签模式 `/^<\/?br(\s[^>]*)?\/?>$/i`；
  - 将匹配的原始节点替换为标准 `<br>` 元素；
  - 不影响代码块内的 `<br>` 文本（pre>code 下的纯文本）。
- 关键设计
  - 正则表达式：`BR_RE = /^<\/?br(\s[^>]*)?\/?>$/i` 兼容多种换行标签格式；
  - 安全处理：只针对无害的换行标签，不引入 rehype-raw，避免任意 HTML 注入；
  - 位置要求：放在 mermaid 转换之后即可，与 rehype-pretty-code / rehype-slug 互不干涉。
- 复杂度
  - 时间复杂度 O(N)，N 为AST节点数；
  - 空间复杂度 O(D)，D为最大嵌套深度。

```mermaid
flowchart TD
Start(["进入 normalizeChildren(node)"]) --> Loop{"遍历 children"}
Loop --> |有空| End(["结束"])
Loop --> |有| CheckRaw{"child.type === 'raw'?"}
CheckRaw --> |否| CheckChildren{"child 有 children?"}
CheckChildren --> |否| NextChild["处理下一个 child"] --> Loop
CheckChildren --> |是| Recurse["递归处理子节点"] --> Loop
CheckRaw --> |是| MatchBR{"匹配换行标签?"}
MatchBR --> |否| NextChild
MatchBR --> |是| Replace["替换为标准 br 元素"]
Replace --> NextChild
NextChild --> Loop
```

**图示来源**
- [rehype-normalize-breaks.ts:21-33](file://apps/web/lib/rehype-normalize-breaks.ts#L21-L33)

**章节来源**
- [rehype-normalize-breaks.ts:1-40](file://apps/web/lib/rehype-normalize-breaks.ts#L1-L40)

### 客户端组件：MermaidBlock
- 职责
  - 从 children 中提取源码字符串；
  - 动态加载 mermaid 库，初始化配置（严格安全级别、字体继承、主题）；
  - 生成唯一 id 并调用 render，得到 SVG；
  - 监听 DOM 主题变化，自动重新渲染；
  - **新增**提供全屏预览对话框，支持缩放（50%–300%）、拖拽平移、恢复默认；
  - 解析失败或无源码时回退为源码展示。
- 关键设计
  - 动态 import：避免没有图表的页面引入大体积库；
  - MutationObserver：订阅 `<html>` 的 class 和 data-theme 变化；
  - 全局自增 id：满足 mermaid.render 的全局唯一性要求；
  - **增强**严格安全级别：输出经过净化，降低 XSS 风险；
  - **新增**全屏预览交互：缩放控制、拖拽平移、状态管理。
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
class FullscreenDialog {
+zoomControls : Button[]
+dragHandlers : PointerEventHandlers
+resetButton : Button
}
MermaidBlock --> ThemeReader : "读取 DOM 主题"
MermaidBlock --> MermaidApi : "动态加载并调用"
MermaidBlock --> FullscreenDialog : "全屏预览交互"
```

**图示来源**
- [mermaid-block.tsx:34-41](file://apps/web/components/markdown/mermaid-block.tsx#L34-L41)
- [mermaid-block.tsx:64-125](file://apps/web/components/markdown/mermaid-block.tsx#L64-L125)
- [mermaid-block.tsx:129-167](file://apps/web/components/markdown/mermaid-block.tsx#L129-L167)
- [mermaid-block.tsx:194-258](file://apps/web/components/markdown/mermaid-block.tsx#L194-L258)

**章节来源**
- [mermaid-block.tsx:1-275](file://apps/web/components/markdown/mermaid-block.tsx#L1-L275)

### 集成点：编辑预览与阅读页
- 编辑预览 `MarkdownPreview`
  - 使用 react-markdown 的 `MarkdownHooks`；
  - 注册完整的 rehype 插件链：`rehypeNormalizeCodeLang` → `rehypeMermaidBlock` → `rehypeNormalizeBreaks` → `rehypeSlug` → `rehypePrettyCode`；
  - 在 components 表中映射 `mermaid-block` 到 `MermaidBlock`。
- 阅读页 `MarkdownRenderer`
  - 与编辑预览保持一致的 rehype 插件顺序；
  - 同样在 components 表中注册 `mermaid-block`。
- 设置页预览
  - 复用完整的 rehype 插件链，确保设置中的 Markdown 也能正确渲染 Mermaid 和代码高亮。

```mermaid
graph LR
EP["编辑预览<br/>MarkdownPreview"] --> RP["阅读页<br/>MarkdownRenderer"]
EP --> SP["设置页预览"]
EP --> NCL["rehypeNormalizeCodeLang"]
RP --> NCL
SP --> NCL
NCL --> MB["rehypeMermaidBlock"]
MB --> NB["rehypeNormalizeBreaks"]
NB --> SL["rehypeSlug"]
SL --> PC["rehypePrettyCode"]
PC --> CM["components 表<br/>mermaid-block -> MermaidBlock"]
CM --> MBD["MermaidBlock"]
MBD --> FD["全屏预览对话框"]
FD --> ZC["缩放控制<br/>50%-300%"]
FD --> DR["拖拽平移"]
FD --> RB["重置按钮"]
```

**图示来源**
- [markdown-preview.tsx:142-148](file://apps/web/components/editor/markdown-preview.tsx#L142-L148)
- [markdown-renderer.tsx:153-159](file://apps/web/components/markdown/markdown-renderer.tsx#L153-L159)
- [settings-markdown-preview.tsx:81-87](file://apps/web/components/settings/markdown-preview.tsx#L81-L87)
- [mermaid-block.tsx:194-258](file://apps/web/components/markdown/mermaid-block.tsx#L194-L258)

**章节来源**
- [markdown-preview.tsx:1-165](file://apps/web/components/editor/markdown-preview.tsx#L1-L165)
- [markdown-renderer.tsx:1-167](file://apps/web/components/markdown/markdown-renderer.tsx#L1-L167)
- [settings-markdown-preview.tsx:1-102](file://apps/web/components/settings/markdown-preview.tsx#L1-L102)

## 依赖关系分析
- 外部依赖
  - mermaid：按需动态加载，仅在存在 mermaid 代码块时引入；
  - lucide-react：全屏预览工具栏图标（Maximize2Icon、RotateCcwIcon、XIcon、ZoomInIcon、ZoomOutIcon）；
  - react-markdown：AST 构建与组件映射；
  - rehype-pretty-code：代码高亮（必须在 mermaid 转换之后执行）；
  - rehype-slug：标题锚点生成。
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
RNCL["rehypeNormalizeCodeLang"] --> RM
RNB["rehypeNormalizeBreaks"] --> RM
RS["rehypeSlug"] --> RM
```

**图示来源**
- [mermaid-block.tsx:34-41](file://apps/web/components/markdown/mermaid-block.tsx#L34-L41)
- [mermaid-block.tsx:4-10](file://apps/web/components/markdown/mermaid-block.tsx#L4-L10)
- [markdown-preview.tsx:142-148](file://apps/web/components/editor/markdown-preview.tsx#L142-L148)
- [rehype-normalize-code-lang.ts:1-61](file://apps/web/lib/rehype-normalize-code-lang.ts#L1-L61)
- [rehype-normalize-breaks.ts:1-40](file://apps/web/lib/rehype-normalize-breaks.ts#L1-L40)
- [rehype-mermaid-block.ts:1-57](file://apps/web/lib/rehype-mermaid-block.ts#L1-L57)

**章节来源**
- [mermaid-block.tsx:1-275](file://apps/web/components/markdown/mermaid-block.tsx#L1-L275)
- [markdown-preview.tsx:1-165](file://apps/web/components/editor/markdown-preview.tsx#L1-L165)
- [rehype-normalize-code-lang.ts:1-61](file://apps/web/lib/rehype-normalize-code-lang.ts#L1-L61)
- [rehype-normalize-breaks.ts:1-40](file://apps/web/lib/rehype-normalize-breaks.ts#L1-L40)
- [rehype-mermaid-block.ts:1-57](file://apps/web/lib/rehype-mermaid-block.ts#L1-L57)

## 性能考量
- 动态加载
  - 通过 `import("mermaid")` 延迟加载，避免无图页面的 bundle 膨胀；
  - 模块级缓存 loader promise，避免重复请求。
- 渲染优化
  - 仅在源码变化时触发渲染；
  - 主题变化通过 MutationObserver 触发，避免轮询；
  - 全屏预览使用 CSS transform 缩放，减少重排。
- 资源控制
  - 严格安全级别减少额外脚本注入；
  - 失败时清理 mermaid 可能残留的错误占位节点。
- **新增**渲染管道优化
  - 代码语言标准化只在必要时修改类名，避免不必要的重新赋值；
  - 换行标签规范化使用正则匹配，快速过滤非换行标签；
  - 插件链按最优顺序执行，减少重复遍历。
- **新增**全屏预览优化
  - 缩放通过容器宽度百分比实现，避免频繁重绘；
  - 拖拽平移使用 Pointer Events API，提供更好的跨设备兼容性；
  - 对话框关闭时自动重置缩放比例，避免状态残留。

[本节为通用指导，无需列出具体文件来源]

## 故障排查指南
- 图表未显示
  - 检查 rehype 插件顺序：`rehypeNormalizeCodeLang` → `rehypeMermaidBlock` → `rehypeNormalizeBreaks` → `rehypeSlug` → `rehypePrettyCode`；
  - 确认代码块语言标记为 `mermaid`，且 className 包含 `language-mermaid`；
  - 检查代码语言标准化是否正确工作，大写语言名应自动转换为小写。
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
  - 检查 CSS 样式是否正确加载，特别是 `.mermaid-fullscreen` 相关样式；
  - 确认 Dialog 组件正确挂载到 body 下。
- **新增**代码高亮问题
  - 检查代码语言标准化是否正常工作，`Python` 应转换为 `python`；
  - 确认 `rehypeNormalizeCodeLang` 排在 `rehypePrettyCode` 之前；
  - 验证 shiki 语言表是否能识别标准化的语言名。
- **新增**换行显示问题
  - 检查 `rehypeNormalizeBreaks` 是否正确处理 `</br>` 等不规范标签；
  - 确认换行标签规范化插件已正确注册；
  - 验证代码块内的 `<br>` 文本未被误处理。
- **新增**安全性问题
  - 确认 mermaid 已使用严格安全级别初始化；
  - 检查输出 SVG 是否经过净化处理；
  - 验证 dangerouslySetInnerHTML 的使用场景是否符合安全要求；
  - 确认换行标签规范化只处理安全的 `<br>` 标签，不引入任意 HTML。

**章节来源**
- [rehype-normalize-code-lang.ts:1-61](file://apps/web/lib/rehype-normalize-code-lang.ts#L1-L61)
- [rehype-mermaid-block.ts:1-57](file://apps/web/lib/rehype-mermaid-block.ts#L1-L57)
- [rehype-normalize-breaks.ts:1-40](file://apps/web/lib/rehype-normalize-breaks.ts#L1-L40)
- [mermaid-block.tsx:82-125](file://apps/web/components/markdown/mermaid-block.tsx#L82-L125)
- [mermaid-block.tsx:129-167](file://apps/web/components/markdown/mermaid-block.tsx#L129-L167)
- [mermaid-block.tsx:194-258](file://apps/web/components/markdown/mermaid-block.tsx#L194-L258)
- [globals.css:1191-1210](file://apps/web/app/globals.css#L1191-L1210)

## 结论
该实现以 rehype 插件链与客户端组件解耦的方式，提供了稳定、可维护的 Mermaid 图表支持。通过严格的插件顺序、动态加载、DOM 主题同步与优雅降级策略，既保证了 SSR 首帧一致性，又兼顾了运行时性能与用户体验。**新增的代码语言标准化和换行标签规范化处理**确保了与整体Markdown渲染管道的一致性，解决了大小写不一致导致的语法高亮失效问题和不规范换行标签的显示问题。**同时增强的完整全屏预览功能**提供了专业的图表查看体验，包括精确的缩放控制(50%-300%)、流畅的鼠标拖拽平移、直观的重置按钮等高级交互特性。**增强的安全性措施**确保了渲染过程的安全可靠，有效防止DOM污染攻击。编辑预览与阅读页共享同一渲染管线，确保了所见即所得的一致性。

[本节为总结性内容，无需列出具体文件来源]
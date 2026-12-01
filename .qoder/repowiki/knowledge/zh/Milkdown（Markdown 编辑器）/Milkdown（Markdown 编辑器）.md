---
kind: external_dependency
name: Milkdown（Markdown 编辑器）
slug: milkdown
category: external_dependency
category_hints:
    - framework_behavior
scope:
    - '**'
---

### ...
- 作为所见即所得编辑器，底层 ProseMirror + remark，文档模型即 Markdown AST，存库与导入均为 `.md` 原文。
- 集成约定：编辑页整页 `"use client"`，通过 `next/dynamic` 加载；图片上传需自写 paste/drop 插件接入 `POST /api/images`；阅读侧与预览共用 react-markdown + shiki 渲染器保证一致性。
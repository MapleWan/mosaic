---
kind: design
name: 全局 5xx 异常过滤器收窄 message 覆写范围
source: session
category: adr
---

# 全局 5xx 异常过滤器收窄 message 覆写范围

_来源：ba79cf7 → ae4ebb4 提交周期内记录的编码计划——内容为规划时意图，实现可能滞后或有出入。_

**状态：** accepted

## 背景
现有 `all-exceptions.filter.ts` 对 `statusCode >= 500` 无条件覆写 message 为「服务器内部错误」，导致业务自定义 message 被吞掉，用户拿不到可操作提示。

## 决策驱动
- 保留业务自定义错误信息
- 提升可诊断性

## 备选方案
- **保持原有无条件覆写** _（已否决）_ — 优点：统一对外文案；缺点：吞掉业务 message
- **仅当 code 仍是 INTERNAL_ERROR 时才覆写** — 优点：带显式业务 code 的 5xx 保留自定义 message；缺点：依赖上层正确设置 code

## 决策
把 `if (statusCode >= 500) message = '服务器内部错误'` 收窄为 `if (statusCode >= 500 && code === ErrorCode.INTERNAL_ERROR)`，`STATUS_TO_CODE` 映射保持不变。

## 影响
加密失败等场景返回 503 `LLM_SECRET_UNAVAILABLE` 时，message 不再被覆盖，前端可展示「服务端未配置 LLM_CONFIG_SECRET，无法保存 API Key，请联系管理员」。
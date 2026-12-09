---
kind: design
name: 日期与「今天」由服务端 Asia/Shanghai 计算，客户端不自算时区
source: session
category: adr
---

# 日期与「今天」由服务端 Asia/Shanghai 计算，客户端不自算时区

_来源：e177c6a → 22913f7 提交周期内记录的编码计划——内容为规划时意图，实现可能滞后或有出入。_

**状态：** accepted

## 背景
打卡连续天数与「今天」的判断依赖时区；客户端本地时区漂移会导致 streak 计算与 day key 不一致。

## 决策驱动
- 跨时区一致性
- 避免客户端漂移
- 与 DISPLAY_TIME_ZONE 对齐

## 备选方案
- **客户端按浏览器时区计算 today/dayKey** _（已否决）_ — 优点：实现简单；缺点：不同浏览器/设备时区不一致，streak 易漂移
- **服务端按 Asia/Shanghai 计算 today 并返回字符串，day 使用 @db.Date** — 优点：与 `lib/format.ts` DISPLAY_TIME_ZONE 一致；客户端仅消费结果，无漂移风险

## 决策
`day` 字段使用 `@db.Date`；`todayInZone(now, 'Asia/Shanghai')` 在服务端计算，并通过 `/journal/today` 响应返回 `today` 字符串，客户端不自算时区。

## 影响
streak 与 day key 稳定；新增时区配置变更需同步 `DISPLAY_TIME_ZONE` 与 `day.util.ts`。
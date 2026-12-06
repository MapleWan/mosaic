---
kind: design
name: 管理后台采用独立 Vite + Vue3 + Element Plus 应用，通过 nginx 反代 API
source: session
category: adr
---

# 管理后台采用独立 Vite + Vue3 + Element Plus 应用，通过 nginx 反代 API

_来源：d365b75 → 1dc9ec3 提交周期内记录的编码计划——内容为规划时意图，实现可能滞后或有出入。_

**状态：** accepted

## 背景
需要一个与主站技术栈解耦的管理界面，用于用户/邀请/站点设置/内容管理，且需独立部署与开发体验。

## 决策驱动
- 前后端解耦（独立构建/部署）
- 复用 `@maple/shared` Zod 契约保证类型一致
- 复用主站 CSRF 双提交模式降低安全风险
- 开发期端口固定便于并行调试

## 备选方案
- **在主站 Next.js 下新增路由渲染管理页面** _（已否决）_ — 优点：共享布局与鉴权中间件；缺点：与主站业务耦合，构建体积增大，无法独立迭代
- **独立 `apps/admin`（Vite + Vue3 + TypeScript + vue-router + pinia + Element Plus），Dockerfile 多阶段构建 + nginx:alpine 托管 dist 并反代 `/api` → api:3001** — 优点：独立构建产物、独立端口（dev 5173 / prod 3002）、CSRF 同源判定不受主站影响

## 决策
新建 `apps/admin`，技术栈为 Vite + Vue3 + TypeScript + vue-router + pinia + Element Plus，fetch 封装照搬 web client 的 CSRF 双提交模式；`docker-compose.yml` 新增 `admin` 服务（端口 3002:80，depends_on api healthy），nginx.conf 随应用存放，将 `/api` 反代到 `api:3001`。根 `package.json` 新增 `dev:admin`，`build`/`typecheck` 纳入 admin。

## 影响
运维需维护第二个静态站点容器；开发期 vite proxy 的 `changeOrigin` 必须为 `false`，使浏览器 Origin(5173) 与 API 收到的 Host 一致，否则全局 CSRF 同源判定会因 Host 被重写为 3001 而一律 403。`verify-api.sh` 新增基线差量断言以兼容含存量内容的共享开发库。
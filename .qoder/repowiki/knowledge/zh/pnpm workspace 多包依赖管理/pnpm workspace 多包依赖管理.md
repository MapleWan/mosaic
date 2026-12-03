---
kind: dependency_management
name: pnpm workspace 多包依赖管理
category: dependency_management
scope:
    - '**'
source_files:
    - package.json
    - pnpm-workspace.yaml
    - pnpm-lock.yaml
    - apps/api/package.json
    - apps/web/package.json
    - packages/shared/package.json
---

## 1. 使用的系统/方案

仓库采用 **pnpm** 作为包管理器，通过 **pnpm workspace** 组织 monorepo，聚合三个子包：
- `apps/api`（NestJS 后端）
- `apps/web`（Next.js 前端）
- `packages/shared`（共享 zod schema 与类型契约）

根 `package.json` 通过 `packageManager` 字段锁定 pnpm 版本为 `12.10.1`，并通过 `engines.node` 要求 Node `>=22.12`。所有第三方依赖的版本在 `pnpm-lock.yaml` 中精确锁定。

## 2. 关键文件

- `package.json`：根工作区脚本、Node 引擎约束、pnpm 版本声明。
- `pnpm-workspace.yaml`：workspace 包路径 (`apps/*`, `packages/*`)、原生二进制构建白名单、供应链冷却期豁免列表。
- `pnpm-lock.yaml`：全仓依赖的精确版本锁文件。
- `apps/api/package.json`：NestJS 应用依赖，引用 `@maple/shared` 为 `workspace:*`。
- `apps/web/package.json`：Next.js 应用依赖，同样以 `workspace:*` 引用 `@maple/shared`。
- `packages/shared/package.json`：共享包，仅依赖 `zod`，通过 `exports` 暴露 `dist/index.js` 与 `dist/index.d.ts`。

## 3. 架构与约定

### 3.1 内部包通过 workspace protocol 共享
`@maple/web` 与 `@maple/api` 均以 `"@maple/shared": "workspace:*"` 引用共享包，而非从 npm registry 拉取。这确保前后端始终使用同一份 zod schema 与类型定义，避免契约漂移。

### 3.2 构建顺序由根脚本编排
根 `scripts.build` 按依赖方向串行执行：先 `@maple/shared build`，再 `@maple/api build`，最后 `@maple/web build`。`typecheck` 也遵循相同顺序。`dev` 脚本则用 `--parallel --filter` 同时启动 web 与 api。

### 3.3 原生模块构建白名单
`pnpm-workspace.yaml` 中的 `allowBuilds` 显式允许以下包运行安装脚本（含原生二进制编译）：
- `@node-rs/argon2`
- `@prisma/client` / `@prisma/engines`
- `esbuild`
- `prisma`
- `sharp`
其余包默认阻断构建脚本，降低供应链攻击面。

### 3.4 供应链冷却期豁免
`minimumReleaseAgeExclude` 针对 `@aws-sdk/client-s3@3.1181.0` 做了精确版本豁免，注释说明“本项目锁定了这些较新的精确版本”，即该版本因太新被 pnpm 默认冷却策略拦截，需显式放行。

### 3.5 依赖版本策略
- 绝大多数依赖使用**精确版本号**（无 `^`/`~`），如 `next@16.4.6`、`react@19.3.1`、`zod@4.6.7`、`@nestjs/core@12.6.3`。
- 少数工具类依赖使用 `^` 前缀，如 `cn@^0.5.2`、`shadcn@^4.23.1`，通常是小体积、向后兼容的工具库。
- 所有版本最终由 `pnpm-lock.yaml` 固化，提交到版本控制。

### 3.6 私有包与注册表
未发现 `.npmrc`、`.pnpmrc` 或 `registry` 配置指向私有 npm registry；也未见 `GOPRIVATE` 等 Go 相关配置。所有依赖均从公共 npm registry 解析。

### 3.7 Docker 与部署侧依赖
`docker-compose.yml` 编排 PostgreSQL 与 RustFS 基础设施，`scripts/deploy.sh`、`scripts/prepare-data-dir.sh`、`scripts/use-env.sh` 负责部署阶段的环境准备，但不涉及 JS 依赖管理。

## 4. 约定与约束

- **包管理器锁定**：根 `package.json` 的 `packageManager: "pnpm@12.10.1"` 强制团队与 CI 使用指定 pnpm 版本。
- **Node 版本约束**：`engines.node >= 22.12` 在 pnpm 安装时校验。
- **Workspace 协议**：内部包统一使用 `workspace:*` 引用 `@maple/shared`，禁止硬编码版本号。
- **构建脚本白名单**：只有 `allowBuilds` 中列出的包可执行安装脚本，其余包默认阻断，这是 pnpm 的安全机制。
- **依赖版本精确化**：除极少数工具外，所有依赖使用精确版本，变更需更新 `pnpm-lock.yaml`。
- **共享契约单一来源**：`packages/shared` 是 zod schema 的唯一发布点，前后端不得各自维护字段定义。
- **构建顺序约束**：根 `build` 脚本强制 shared → api → web 的顺序，违反此顺序会导致类型缺失或 API 未就绪。
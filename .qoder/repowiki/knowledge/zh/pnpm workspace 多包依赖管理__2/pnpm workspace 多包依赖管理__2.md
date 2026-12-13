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
    - apps/admin/package.json
    - packages/shared/package.json
    - docker-compose.yml
---

## 1. 使用的系统/方案

仓库采用 **pnpm + pnpm workspace** 作为唯一的 JavaScript/TypeScript 依赖管理方案，配合 `pnpm-lock.yaml` 锁定文件保证可复现安装。

- 根 `package.json` 通过 `"packageManager": "pnpm@12.10.1"` 与 `.nvmrc`（Node `>=22.12`）共同约束运行时与包管理器版本。
- 根 `pnpm-workspace.yaml` 声明工作区成员：`apps/*` 与 `packages/*`。
- 所有第三方依赖以**精确版本号**（如 `"next": "16.4.6"`、`"zod": "4.6.7"`、`"@nestjs/core": "12.6.3"`）声明在各自包的 `dependencies` / `devDependencies` 中，而非范围符号（除少数工具如 `vue: ^3.5.24`、`vite: ^7.2.4` 等）。根脚本统一通过 `pnpm --filter <pkg>` 调用各子包命令。

## 2. 关键文件

| 文件 | 作用 |
| --- | --- |
| `package.json` | 根工作区入口，声明 Node/pnpm 引擎、顶层脚本（`build`、`typecheck`、`db:migrate`、`infra:*`、`deploy*`） |
| `pnpm-workspace.yaml` | 工作区成员与构建/供应链策略 |
| `pnpm-lock.yaml` | 全仓依赖树锁定文件 |
| `apps/api/package.json` | NestJS API 依赖（NestJS 12、Prisma 7、LangChain、AWS S3 SDK、sharp、argon2 等） |
| `apps/web/package.json` | Next.js 16 + React 19 + Tailwind v4 + shadcn/ui 生态 |
| `apps/admin/package.json` | Vue 3 + Vite 7 管理后台 |
| `packages/shared/package.json` | 共享 Zod schema 包，通过 `exports` 暴露 `dist/index.js` 与类型定义 |
| `docker-compose.yml` | 编排 PostgreSQL + RustFS 基础设施 |

## 3. 架构与约定

### 3.1 包划分
- `apps/*`：应用包（`@maple/api`、`@maple/web`、`@maple/admin`），均为 `"private": true`，不发布。
- `packages/*`：内部库包（当前仅 `@maple/shared`），对外通过 `exports` 字段提供 ESM 入口与类型。
- 应用包通过 `"@maple/shared": "workspace:*"` 引用共享包，由 pnpm workspace 解析到本地源码，无需发布即可使用。

### 3.2 构建顺序
根 `build` 脚本显式指定依赖顺序：先 `@maple/shared build`，再依次 `api` → `web` → `admin`。`typecheck` 同样先 build shared 再 `-r typecheck`，确保类型检查时共享包已编译。

### 3.3 原生二进制与构建豁免
`pnpm-workspace.yaml` 的 `allowBuilds` 白名单明确允许以下包执行安装脚本（含原生编译）：
- `@node-rs/argon2`
- `@prisma/client`
- `@prisma/engines`
- `esbuild`
- `prisma`
- `sharp`
其余包默认阻断 `build` 脚本，这是仓库对供应链安全的主动限制。

### 3.4 供应链冷却期豁免
`minimumReleaseAgeExclude` 为三个较新发布的精确版本包申请豁免，避免 pnpm 因“发布太新”而拒绝安装：
- `@aws-sdk/client-s3@3.1181.0`
- `@langchain/langgraph-sdk@1.18.1`
- `@langchain/langgraph@1.8.0`

### 3.5 Prisma 集成
API 包内 `prisma/` 目录包含 `schema.prisma`、`migrations/` 与 `migration_lock.toml`；`package.json` 中 `scripts` 暴露 `db:generate`、`db:migrate`、`db:deploy`、`db:seed`，并通过 `prisma.seed` 指向 `tsx prisma/seed.ts`。根脚本 `db:migrate` / `db:deploy` / `db:seed` 转发到 `@maple/api`。

### 3.6 无私有注册表配置
仓库未配置 `.npmrc` 或 `pnpm-workspace.yaml` 中的 `registry` / `ignore-scripts` 之外的私有源设置，也未见 `GOPRIVATE`、`vendor/` 目录——即**不使用私有 npm registry 或 vendor 策略**，全部依赖来自公共 npm 源。

## 4. 约定与约束

- **包管理器固定**：根 `package.json` 的 `packageManager` 字段锁定 pnpm 版本，CI/本地需使用对应 pnpm。
- **Node 版本固定**：根 `package.json` 的 `engines.node = ">=22.12"` 与 `.nvmrc` 共同约束运行环境。
- **依赖版本精确化**：绝大多数依赖使用精确版本号（非 `^`/`~`），变更需显式更新 `package.json` 并重新生成 `pnpm-lock.yaml`。
- **内部包通过 workspace 协议引用**：`@maple/shared` 以 `workspace:*` 形式被 `apps/api`、`apps/web`、`apps/admin` 引用，禁止直接写路径或版本号。
- **构建脚本按依赖顺序执行**：根 `build` / `typecheck` 脚本强制先 build `@maple/shared`，再处理其他包。
- **原生包构建需白名单授权**：只有 `pnpm-workspace.yaml` 中 `allowBuilds` 列出的包才允许执行安装脚本，新增需要原生编译的依赖必须在此登记。
- **新发布包需评估供应链冷却期**：若引入刚发布的包导致安装失败，需在 `minimumReleaseAgeExclude` 中补充条目（已有 3 项先例）。
- **基础设施依赖通过 docker-compose 管理**：PostgreSQL、RustFS 等外部服务由 `docker-compose.yml` 编排，根脚本 `infra:up` / `infra:down` / `stack:up:prod` 等封装调用。

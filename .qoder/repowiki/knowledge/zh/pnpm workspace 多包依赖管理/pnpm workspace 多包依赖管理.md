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
    - .nvmrc
    - apps/api/package.json
    - apps/web/package.json
    - apps/admin/package.json
    - packages/shared/package.json
---

## 1. 使用的系统/工具

- **包管理器**: pnpm（根 `package.json` 中声明 `"packageManager": "pnpm@12.10.1"`，配合 `.nvmrc` 指定 Node 版本 `22`）。
- **工作区**: `pnpm-workspace.yaml` 声明 `apps/*` 与 `packages/*` 两个 glob 作为 workspace 成员。
- **锁文件**: 根目录 `pnpm-lock.yaml` 锁定所有包的精确版本。
- **私有包发布**: 无 npm registry / `.npmrc` / `GOPRIVATE` 等配置；内部包通过 `workspace:*` 协议在本地解析，不经过远端 registry。
- **Docker 编排**: `docker-compose.yml` 编排 PostgreSQL、RustFS 与三端服务，属于运行时依赖而非代码依赖。

## 2. 关键文件

- 根: `package.json`、`pnpm-workspace.yaml`、`pnpm-lock.yaml`、`.nvmrc`
- 应用:
  - `apps/api/package.json` — NestJS API（`@maple/api`）
  - `apps/web/package.json` — Next.js 主站（`@maple/web`）
  - `apps/admin/package.json` — Vue3 管理后台（`@maple/admin`）
- 共享契约包: `packages/shared/package.json`（`@maple/shared`，仅暴露 `dist/index.js` + `dist/index.d.ts`）

## 3. 架构与约定

### 3.1 工作区结构

```text
maple/
├── apps/api          # @maple/api   (NestJS)
├── apps/web          # @maple/web   (Next.js)
├── apps/admin        # @maple/admin (Vue3 + Vite)
├── packages/shared   # @maple/shared (纯 TS 契约包)
└── package.json      # 根脚本 + pnpm 配置入口
```

`pnpm-workspace.yaml` 的 `packages` 字段只包含 `apps/*` 和 `packages/*`，因此根 `package.json` 本身不是 workspace 成员，其 `scripts` 通过 `pnpm --filter <name>` 调用各子包。

### 3.2 内部包引用约定

三个应用均以 `"@maple/shared": "workspace:*"` 引用共享包，表示使用本地源码而非已发布的版本。`packages/shared` 通过 `exports` 字段以 ESM 形式暴露类型与实现：

```json
"exports": {
  ".": { "types": "./dist/index.d.ts", "import": "./dist/index.js" }
}
```

`packages/shared` 自身只依赖 `zod`，并通过 `tsc -p tsconfig.json` 编译到 `dist/`，被其他包通过 `workspace:*` 消费。

### 3.3 版本策略

- **精确版本**: 除少数 UI 库（如 `vue ^3.5.24`、`vite ^7.2.4`、`shadcn ^4.23.1`、`cn ^0.5.2`）使用 caret 范围外，其余第三方依赖均使用**精确版本号**（如 `next@16.4.6`、`react@19.3.1`、`@nestjs/core@12.6.3`、`prisma@7.10.1`、`zod@4.6.7`），由 `pnpm-lock.yaml` 固化。
- **Node 版本约束**: 根 `package.json` 的 `engines.node = ">=22.12"`，`.nvmrc` 固定为 `22`。
- **构建脚本顺序**: 根 `build` 先 `@maple/shared build`，再依次 build api → web → admin，保证契约包先行编译。

### 3.4 原生模块与构建豁免

`pnpm-workspace.yaml` 显式开启 `allowBuilds`，允许以下包执行安装脚本（用于编译原生二进制或 Prisma 引擎）：

- `@node-rs/argon2`
- `@prisma/client`
- `@prisma/engines`
- `esbuild`
- `prisma`
- `sharp`

同时通过 `minimumReleaseAgeExclude` 豁免供应链冷却期检查，针对 `@aws-sdk/client-s3@3.1181.0` 这一较新精确版本。

### 3.5 根脚本聚合

根 `package.json` 提供统一入口：

| 脚本 | 作用 |
|---|---|
| `dev` | `pnpm --parallel --filter @maple/web --filter @maple/api --filter @maple/admin dev` |
| `build` | 按 shared → api → web → admin 顺序构建 |
| `typecheck` | 先 build shared，再 `-r typecheck` |
| `db:migrate` / `db:deploy` / `db:seed` | 转发到 `@maple/api` 的 prisma 命令 |
| `env:dev` / `env:prod` | 调用 `scripts/use-env.sh` 切换 `.env.*` |
| `infra:up` / `infra:down` | `docker compose up/down postgres db-init rustfs` |
| `stack:up:prod` / `stack:down:prod` | `docker compose --env-file .env.production up -d --build` |
| `deploy*` | 调用 `scripts/deploy.sh` |

## 4. 约定与约束

- **包管理器锁定**: 项目强制使用 pnpm（`packageManager` 字段 + `pnpm-lock.yaml`），未使用 npm/yarn/poetry/go mod。
- **工作区成员**: 只有 `apps/*` 与 `packages/*` 下的包参与 workspace；根 `package.json` 仅作为脚本聚合层。
- **内部包协议**: 跨包引用一律使用 `workspace:*`，禁止直接写版本号引用 `@maple/shared`。
- **共享包发布格式**: `packages/shared` 通过 `files: ["dist"]` 与 `exports` 字段限定对外产物，仅发布编译后的 ESM 与类型声明。
- **原生模块白名单**: 只有 `pnpm-workspace.yaml` 中 `allowBuilds` 列出的包可执行安装脚本，其余默认阻断。
- **供应链安全**: 对 `@aws-sdk/client-s3@3.1181.0` 使用 `minimumReleaseAgeExclude` 豁免冷却期，其余包受默认保护。
- **Node 版本**: 要求 Node ≥ 22.12（`.nvmrc` 固定 22）。
- **数据库依赖**: Prisma schema 位于 `apps/api/prisma/schema.prisma`，迁移文件位于 `apps/api/prisma/migrations/`，通过 `pnpm --filter @maple/api db:migrate` 等脚本管理。
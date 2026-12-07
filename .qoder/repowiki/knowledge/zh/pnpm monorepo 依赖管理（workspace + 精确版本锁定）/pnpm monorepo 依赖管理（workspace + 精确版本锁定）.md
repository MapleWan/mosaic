---
kind: dependency_management
name: pnpm monorepo 依赖管理（workspace + 精确版本锁定）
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
---

## 1. 使用的系统/方法

- **包管理器**：pnpm，根 `package.json` 中通过 `"packageManager": "pnpm@12.10.1"` 与 `.nvmrc`（Node >=22.12）共同约束工具链版本。
- **仓库结构**：pnpm workspace monorepo，由根 `pnpm-workspace.yaml` 声明 `apps/*` 与 `packages/*` 两个目录为工作区。
- **锁文件**：使用 pnpm 的 `pnpm-lock.yaml` 作为唯一权威依赖解析结果，未引入 npm/yarn lock 或 vendored 目录。
- **私有包发布**：无私有 registry 配置（仓库根不存在 `.npmrc`），所有包均为本地 workspace 内联引用，不发布到远端。
- **原生构建白名单**：通过 `pnpm-workspace.yaml` 的 `allowBuilds` 显式放行需要编译原生二进制 / 下载 Prisma 引擎的包。

## 2. 关键文件

| 文件 | 作用 |
| --- | --- |
| `package.json`（根） | 声明 `packageManager`、`engines.node`、顶层脚本（`dev`/`build`/`typecheck`/`db:*`/`infra:*`/`deploy:*`） |
| `pnpm-workspace.yaml` | 声明 workspace 成员、`allowBuilds` 白名单、`minimumReleaseAgeExclude` 供应链冷却期豁免 |
| `pnpm-lock.yaml` | 全仓依赖解析快照（未纳入本文分析内容） |
| `apps/api/package.json` | NestJS API 应用依赖（`@nestjs/*`、`prisma`、`pg`、`sharp`、`zod`、`@aws-sdk/client-s3` 等） |
| `apps/web/package.json` | Next.js 前端依赖（`next`、`react`、`tailwindcss`、`@milkdown/*`、`mermaid` 等） |
| `apps/admin/package.json` | Vue3 + Vite 管理后台依赖（`vue`、`vue-router`、`vite`、`vue-tsc`） |
| `packages/shared/package.json` | 共享 SDK `@maple/shared`，仅依赖 `zod`，通过 `exports` 暴露 `dist/index.js` 与类型 |
| `scripts/use-env.sh` | 切换 `.env.develop` / `.env.production` 环境变量的辅助脚本 |

## 3. 架构与约定

### 3.1 工作区划分
- 每个应用都是独立的 npm package：`@maple/api`、`@maple/web`、`@maple/admin`，均标记 `"private": true`，不会被发布。
- 共享契约包 `@maple/shared` 位于 `packages/shared`，通过 `exports` 字段以 ESM 形式对外暴露 `dist/index.js` 与 `dist/index.d.ts`，是前后端唯一的 Zod schema / z.infer 契约来源。

### 3.2 内部依赖通过 `workspace:*` 引用
三个应用均以 `"@maple/shared": "workspace:*"` 引用共享包，pnpm 会将其解析为本地 symlink，无需发布即可在 dev/build 中使用。该模式在 `apps/api`、`apps/web`、`apps/admin` 三处一致出现。

### 3.3 版本策略：精确版本 + 锁文件
除少数 UI 库（如 `vue`、`vue-router`、`vite`、`vue-tsc`、`cn`、`shadcn`）使用 `^` 范围外，绝大多数生产依赖都写死精确版本号（例如 `"@nestjs/core": "12.6.3"`、`"next": "16.4.6"`、`"zod": "4.6.7"`、`"@aws-sdk/client-s3": "3.1181.0"`）。根 `package.json` 中的 `devDependencies` 也全部使用精确版本（`typescript: 6.0.3`、`@types/node: 22.20.7`）。

### 3.4 构建顺序与脚本编排
根 `package.json` 的 `build` 脚本按固定顺序串行执行：
```
pnpm --filter @maple/shared build && pnpm --filter @maple/api build && pnpm --filter @maple/web build && pnpm --filter @maple/admin build
```
即先编译 `@maple/shared`，再依次构建 api → web → admin。`typecheck` 同样先 build shared 再 `-r typecheck` 递归检查所有子包。

### 3.5 原生依赖与供应链安全
`pnpm-workspace.yaml` 中显式列出允许执行安装脚本的包：
- `@node-rs/argon2`、`@prisma/client`、`@prisma/engines`、`esbuild`、`prisma`、`sharp`
其余包默认阻断安装脚本，避免意外执行任意代码。
同时通过 `minimumReleaseAgeExclude` 对 `@aws-sdk/client-s3@3.1181.0` 做供应链冷却期豁免，注释说明原因是“本项目锁定了这些较新的精确版本”。

### 3.6 数据库与基础设施依赖
- 数据库访问通过 Prisma：`apps/api/package.json` 中声明 `@prisma/client`、`@prisma/adapter-pg`、`prisma`，并在 `scripts` 中提供 `db:generate`、`db:migrate`、`db:deploy`、`db:seed`；根脚本通过 `--filter @maple/api` 转发。
- 基础设施（Postgres、rustfs）通过 `docker-compose.yml` 与 `docker/postgres/Dockerfile` 管理，不在 npm 依赖中声明。

## 4. 约定与约束

- **包管理器锁定**：根 `package.json` 的 `packageManager` 字段强制使用 pnpm 12.10.1。
- **Node 版本要求**：`engines.node = ">=22.12"`，配合 `.nvmrc` 统一运行时版本。
- **Workspace 成员**：只有 `apps/*` 与 `packages/*` 下的包参与 workspace 解析。
- **内部包引用方式**：跨应用共享依赖一律使用 `"@maple/shared": "workspace:*"`，禁止直接路径引用或硬编码绝对路径。
- **原生构建白名单**：只有 `pnpm-workspace.yaml` 中 `allowBuilds` 列出的包可执行安装脚本，其余默认阻断。
- **供应链冷却期豁免**：仅 `@aws-sdk/client-s3@3.1181.0` 被加入 `minimumReleaseAgeExclude`，其他新发布包仍受冷却期保护。
- **构建顺序**：`build` 与 `typecheck` 脚本必须保持 `shared → api → web → admin` 的顺序，因为后续包依赖 shared 的 `dist` 产物。
- **API 迁移脚本**：Prisma 相关命令统一通过 `apps/api/package.json` 的 `scripts` 暴露，再由根脚本转发，避免在各处重复定义。
- **无私有 registry**：仓库未配置 `.npmrc`，所有依赖来自公共 npm registry 与本地 workspace，不涉及私有源鉴权。

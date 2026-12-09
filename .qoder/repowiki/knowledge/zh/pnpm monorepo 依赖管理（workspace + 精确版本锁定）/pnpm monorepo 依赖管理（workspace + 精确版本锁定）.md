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
    - .nvmrc
    - apps/api/package.json
    - apps/web/package.json
    - apps/admin/package.json
    - packages/shared/package.json
---

## 1. 使用的系统/工具

- **包管理器**：pnpm，通过根 `package.json` 的 `packageManager: "pnpm@12.10.1"` 字段与 `.nvmrc` 中的 Node `>=22.12` 共同约束运行环境。
- **仓库结构**：pnpm workspace，由根 `pnpm-workspace.yaml` 声明 `apps/*` 与 `packages/*` 两个目录为工作区。
- **锁文件**：根级 `pnpm-lock.yaml`，所有包的依赖树被统一锁定，无各子包独立 lockfile。
- **私有包发布**：未发现 `.npmrc`、`NPM_TOKEN`、私有 registry 配置；`@maple/shared` 通过 `workspace:*` 协议在本地解析，未发布到 npm。
- **构建脚本**：根 `package.json` 的 `build` / `dev` / `typecheck` 等脚本使用 `pnpm --filter <pkg>` 按工作区过滤执行，是统一的入口。

## 2. 关键文件

| 文件 | 作用 |
|---|---|
| `package.json`（根） | 声明 `packageManager`、`engines.node`、顶层 scripts（`dev`/`build`/`db:migrate`/`infra:up` 等） |
| `pnpm-workspace.yaml` | 声明工作区目录、`allowBuilds` 白名单、`minimumReleaseAgeExclude` |
| `pnpm-lock.yaml` | 全仓依赖锁定文件 |
| `apps/api/package.json` | NestJS API 依赖（`@nestjs/*`、`prisma`、`pg`、`sharp`、`zod` 等） |
| `apps/web/package.json` | Next.js 站点依赖（`next`、`react`、`tailwindcss`、`@milkdown/*` 等） |
| `apps/admin/package.json` | Vue3 管理后台依赖（`vue`、`vite`、`vue-router`） |
| `packages/shared/package.json` | 共享 TS 包，`exports` 仅暴露 `dist/index.js`，`dependencies` 仅 `zod` |
| `.nvmrc` | 指定 Node 版本范围 `>=22.12` |

## 3. 架构与约定

### 3.1 工作区划分
- `apps/*`：三个应用（`@maple/api`、`@maple/web`、`@maple/admin`），均为 `private: true`，不发布。
- `packages/*`：`@maple/shared`，通过 `files: ["dist"]` 与 `exports` 字段对外暴露编译产物，供其他工作区以 `workspace:*` 引用。

### 3.2 版本策略
- 第三方依赖在各自 `package.json` 中写**精确版本号**（如 `next: "16.4.6"`、`zod: "4.6.7"`、`@nestjs/core: "12.6.3"`），而非 caret/range 语义。
- 少数 UI 类依赖使用 `^` 前缀（如 `vue: "^3.5.24"`、`vite: "^7.2.4"`、`cn: "^0.5.2"`、`shadcn: "^4.23.1"`），其余多为精确版本。
- 跨包共享依赖（如 `zod`、`typescript`、`@types/node`）在各包中重复声明但保持版本一致，由 pnpm 的 hoisting 机制去重。

### 3.3 原生模块构建白名单
`pnpm-workspace.yaml` 中显式开启 `allowBuilds`，允许以下包执行安装脚本（用于原生二进制 / Prisma 引擎）：
- `@node-rs/argon2`
- `@prisma/client`
- `@prisma/engines`
- `esbuild`
- `prisma`
- `sharp`

### 3.4 供应链冷却期豁免
`pnpm-workspace.yaml` 的 `minimumReleaseAgeExclude` 中排除了 `@aws-sdk/client-s3@3.1181.0`，注释说明该项目锁定了该较新的精确版本，需要跳过 pnpm 默认的“新包冷却期”检查。

### 3.5 依赖来源
- 全部从公共 npm registry 拉取（未见 `.npmrc` 或 `registry` 配置）。
- 内部包 `@maple/shared` 通过 `workspace:*` 协议本地解析，不经 registry。

## 4. 约定与约束

- **包管理器锁定**：根 `package.json` 的 `packageManager` 字段强制使用 pnpm `12.10.1`，配合 `.nvmrc` 的 `>=22.12` 约束运行时。
- **工作区协议**：应用对共享包的引用统一使用 `workspace:*`（见 `apps/api`、`apps/web`、`apps/admin` 的 `@maple/shared` 依赖项）。
- **构建脚本入口**：所有跨包操作通过根 `package.json` 的 `scripts` 调用 `pnpm --filter`，禁止直接在各子包内手动拼命令。
- **原生模块需白名单**：任何新增需要 `preinstall`/`install` 脚本的原生依赖，需在 `pnpm-workspace.yaml` 的 `allowBuilds` 中显式添加，否则会被默认阻断。
- **新包需豁免冷却期**：若引入刚发布的依赖且触发 pnpm 的 minimum release age 检查，需在 `minimumReleaseAgeExclude` 中添加精确版本条目（当前仅 `@aws-sdk/client-s3@3.1181.0`）。
- **类型检查顺序**：根 `typecheck` 脚本先 `pnpm --filter @maple/shared build` 生成 `dist`，再 `pnpm -r typecheck`，确保 `@maple/shared` 的 `exports` 类型可用后再对其他包做类型检查。
- **数据库脚本集中**：`db:migrate`、`db:deploy`、`db:seed` 均转发到 `@maple/api`，schema 定义位于 `apps/api/prisma/schema.prisma`，迁移位于 `apps/api/prisma/migrations/`。
- **Docker 镜像**：各 app 目录下含 `Dockerfile`，依赖安装阶段复用 pnpm workspace 与 lockfile，保证容器内依赖与本地一致。
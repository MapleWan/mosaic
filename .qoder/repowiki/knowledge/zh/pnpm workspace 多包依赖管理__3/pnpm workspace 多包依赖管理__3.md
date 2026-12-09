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

- **包管理器**：pnpm（根 `package.json` 中声明 `"packageManager": "pnpm@12.10.1"`，配合 `pnpm-lock.yaml` 锁文件）。
- **工作区**：`pnpm-workspace.yaml` 将 `apps/*` 与 `packages/*` 纳入同一工作区，实现跨包共享依赖与本地包引用。
- **Node 版本约束**：根 `package.json` 的 `engines.node = ">=22.12"` + `.nvmrc` 锁定运行时 Node 版本。
- **私有包发布**：`packages/shared` 通过 `exports` 字段以 ESM 形式暴露类型与代码，被其他包以 `workspace:*` 引用，不经过 npm registry。

## 2. 关键文件

- 根级：`package.json`、`pnpm-workspace.yaml`、`pnpm-lock.yaml`、`.nvmrc`
- 应用包：`apps/api/package.json`、`apps/web/package.json`、`apps/admin/package.json`
- 共享包：`packages/shared/package.json`、`packages/shared/tsconfig.json`
- 构建期配置：`apps/api/prisma.config.ts`、`apps/api/tsconfig.build.json`、`apps/web/next.config.ts`

## 3. 架构与约定

### 3.1 工作区结构

```text
Mosaic/
├── apps/
│   ├── api/          # NestJS 后端 (@maple/api)
│   ├── web/          # Next.js 主站 (@maple/web)
│   └── admin/        # Vue3 管理后台 (@maple/admin)
├── packages/
│   └── shared/       # 共享 TS 类型/工具 (@maple/shared)
```

根 `package.json` 通过 `pnpm --filter @maple/<app>` 脚本编排各子包的 dev/build/typecheck/db 命令，形成统一的 monorepo 入口。

### 3.2 内部包引用约定

所有对外部消费者可见的内部包统一使用 `workspace:*` 协议引用，例如：
- `apps/api/package.json` → `"@maple/shared": "workspace:*"`
- `apps/web/package.json` → `"@maple/shared": "workspace:*"`
- `apps/admin/package.json` → `"@maple/shared": "workspace:*"`

`packages/shared` 通过 `exports` 字段同时提供 `types` 与 `import` 入口，确保 TypeScript 类型与运行时 ESM 一致。

### 3.3 依赖版本策略

- **精确版本**：绝大多数第三方依赖在各自 `package.json` 中以固定版本号声明（如 `"next": "16.4.6"`、`"zod": "4.6.7"`、`"@nestjs/core": "12.6.3"`），而非范围符号，保证可复现安装。
- **少数范围符号**：仅 `apps/admin` 的 Vue 生态（`vue`、`vue-router`、`@vitejs/plugin-vue`、`vite`、`vue-tsc`）以及 `apps/web` 的 `cn`、`shadcn` 使用了 `^` 前缀，属于 UI 层开发依赖。
- **`devDependencies` 与 `dependencies` 分离清晰**：NestJS CLI、Vitest、Prisma CLI、TypeScript 等仅构建/测试期工具放在 `devDependencies`；运行期库放入 `dependencies`。

### 3.4 原生模块与构建脚本白名单

`pnpm-workspace.yaml` 中的 `allowBuilds` 显式允许以下包执行安装脚本（用于编译原生二进制或 Prisma 引擎）：
- `@node-rs/argon2`
- `@prisma/client`
- `@prisma/engines`
- `esbuild`
- `prisma`
- `sharp`

其余包默认阻断 build 脚本，属于供应链安全加固措施。

### 3.5 供应链冷却期豁免

`pnpm-workspace.yaml` 的 `minimumReleaseAgeExclude` 为 `@aws-sdk/client-s3@3.1181.0` 豁免 pnpm 的 minimum release age 检查，原因是该包版本较新且已被项目锁定。

### 3.6 数据库依赖

- `apps/api` 使用 Prisma（`@prisma/client` + `prisma` + `@prisma/adapter-pg`）+ PostgreSQL（`pg`）。
- Prisma schema 位于 `apps/api/prisma/schema.prisma`，迁移位于 `apps/api/prisma/migrations/`，并通过 `pnpm db:migrate` / `db:deploy` / `db:seed` 脚本管理。

## 4. 约定与约束

- **包名命名空间**：所有包统一使用 `@maple/` scope（`@maple/api`、`@maple/web`、`@maple/admin`、`@maple/shared`）。
- **版本锁定**：所有依赖以精确版本号声明，变更需同步更新 `pnpm-lock.yaml`。
- **工作区协议**：内部包之间必须通过 `workspace:*` 引用，不得从 npm registry 拉取同名包。
- **构建脚本白名单**：只有 `allowBuilds` 列表中列出的包才被允许执行安装脚本，新增需要原生编译的依赖需在 `pnpm-workspace.yaml` 中显式添加。
- **Node 版本**：要求 Node `>=22.12`，由根 `package.json` 的 `engines` 与 `.nvmrc` 共同约束。
- **共享包发布契约**：`packages/shared` 通过 `exports` 字段暴露 `.` 入口，新增导出需同步维护 `dist/index.d.ts` 与 `dist/index.js`（由 `tsc -p tsconfig.json` 生成）。
- **顶层脚本编排**：根 `package.json` 的 `scripts` 是唯一的 monorepo 入口，新增子包需在此注册对应的 `--filter` 命令。
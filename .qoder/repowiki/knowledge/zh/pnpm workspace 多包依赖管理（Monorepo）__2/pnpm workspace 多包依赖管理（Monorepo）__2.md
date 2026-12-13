---
kind: dependency_management
name: pnpm workspace 多包依赖管理（Monorepo）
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

仓库采用 **pnpm + pnpm workspace** 作为唯一的 JavaScript/TypeScript 依赖管理系统，配合 `pnpm-lock.yaml` 锁定所有第三方包的精确版本。根 `package.json` 通过 `packageManager: "pnpm@12.10.1"` 与 `engines.node >=22.12` 强制工具链版本；工作区由根目录的 `pnpm-workspace.yaml` 声明。

## 2. 关键文件

- 根 `package.json`：定义 `dev` / `build` / `typecheck` / `db:*` / `infra:*` / `deploy` 等顶层脚本，统一使用 `pnpm --filter <pkg>` 在子包间编排命令。
- `pnpm-workspace.yaml`：声明 `apps/*` 与 `packages/*` 为工作区包；通过 `allowBuilds` 白名单放行需要编译原生二进制或 Prisma 引擎的包；通过 `minimumReleaseAgeExclude` 豁免供应链冷却期检查。
- `pnpm-lock.yaml`：全局锁文件，锁定全部依赖的精确版本。
- `apps/api/package.json`：NestJS API 包 `@maple/api`，依赖 `@nestjs/*`、`prisma`、`@aws-sdk/client-s3`、`@langchain/*`、`sharp` 等。
- `apps/web/package.json`：Next.js 主站 `@maple/web`，依赖 `next`、`react`、`tailwindcss`、`milkdown`、`mermaid` 等。
- `apps/admin/package.json`：Vue3 管理后台 `@maple/admin`，依赖 `vue`、`vite`、`vue-router`。
- `packages/shared/package.json`：内部共享类型包 `@maple/shared`，仅依赖 `zod`，通过 `exports` 暴露 `dist/index.js` 与 `dist/index.d.ts`。

## 3. 架构与约定

### 3.1 工作区结构

```text
apps/
├── api      → @maple/api   (NestJS)
├── web      → @maple/web   (Next.js)
└── admin    → @maple/admin (Vue3 + Vite)
packages/
└── shared   → @maple/shared (纯 TS 类型/常量库)
```

`pnpm-workspace.yaml` 中 `packages: ["apps/*", "packages/*"]` 使这四个包互相可见。跨包引用一律使用 `workspace:*` 协议：
- `apps/api`、`apps/web`、`apps/admin` 均声明 `"@maple/shared": "workspace:*"`。
- 根 `package.json` 的 `build` 脚本先执行 `pnpm --filter @maple/shared build`，再依次构建 api / web / admin，保证共享包先产出 `dist`。

### 3.2 版本策略

- **生产依赖**：绝大多数使用**精确版本号**（如 `"@nestjs/core": "12.6.3"`、`"next": "16.4.6"`、`"zod": "4.6.7"`），不写范围前缀，确保可复现安装。
- **少数开发依赖**：使用 `^` 范围（如 `"vue": "^3.5.24"`、`"vite": "^7.2.4"`、`"shadcn": "^4.23.1"`），集中在 devDependencies 中，便于开发期升级。
- **内部包**：`@maple/shared` 对外发布产物位于 `dist`，`files: ["dist"]` + `exports` 字段控制导出路径。

### 3.3 原生/构建脚本白名单

`pnpm-workspace.yaml` 的 `allowBuilds` 显式允许以下包执行安装脚本：
`@node-rs/argon2`、`@prisma/client`、`@prisma/engines`、`esbuild`、`prisma`、`sharp`。
其余包默认阻断 `install` 脚本，属于安全加固措施。

### 3.4 供应链冷却期豁免

`minimumReleaseAgeExclude` 列出了三个较新且被精确锁定的包：
`@aws-sdk/client-s3@3.1181.0`、`@langchain/langgraph-sdk@1.18.1`、`@langchain/langgraph@1.8.0`。
这些包因版本过新会被 pnpm 的供应链冷却期拦截，故在此豁免。

### 3.5 基础设施与部署

- 数据库迁移由 `apps/api` 的 `prisma` 驱动，脚本经根 `db:migrate` / `db:deploy` / `db:seed` 转发。
- 基础设施（PostgreSQL、RustFS）通过 `docker-compose.yml` 与 `scripts/prepare-data-dir.sh` 管理。
- 部署脚本位于 `scripts/deploy.sh`、`scripts/deploy-production.sh`、`scripts/use-env.sh`，并通过根 `deploy` / `env:dev` / `env:prod` 暴露。

## 4. 约定与约束

- **包管理器固定**：根 `package.json` 的 `packageManager: "pnpm@12.10.1"` 要求使用指定版本的 pnpm。
- **Node 版本约束**：`engines.node >=22.12` 限定运行环境。
- **工作区包必须用 `workspace:*` 引用**：`@maple/shared` 在三个 app 中均以 `"@maple/shared": "workspace:*"` 声明，禁止直接写版本号。
- **构建顺序**：根 `build` 脚本强制先 `@maple/shared` 再 `api` / `web` / `admin`，`typecheck` 同样先 build shared 再 `-r typecheck`。
- **原生包需白名单**：任何新增需要 `install` 脚本的原生依赖，需在 `pnpm-workspace.yaml` 的 `allowBuilds` 中显式添加，否则安装失败。
- **新版本包需豁免冷却期**：若引入的新包被 pnpm 供应链冷却期拦截，需在 `minimumReleaseAgeExclude` 中补充条目并附带精确版本。
- **无私有 npm registry 配置**：仓库未配置 `.npmrc` / `pnpm.config.yaml` 中的私有源，也未见 `GOPRIVATE` 等 Go 相关变量——本项目为纯 JS/TS monorepo，不涉及 Go 依赖管理。
- **无 vendoring**：依赖通过 pnpm 从公共 registry 拉取并写入 `pnpm-lock.yaml`，未见 vendor 目录或内嵌源码策略。

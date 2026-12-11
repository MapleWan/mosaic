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
    - apps/api/Dockerfile
    - apps/web/Dockerfile
    - apps/admin/Dockerfile
---

## 1. 使用的系统/方案

仓库采用 **pnpm workspace** 作为 Monorepo 的依赖管理与构建编排方案，配合 `pnpm-lock.yaml` 锁定所有第三方包的精确版本。根 `package.json` 通过 `packageManager: "pnpm@12.10.1"` 与 `engines.node >= 22.12` 强制工具链版本；顶层脚本使用 `pnpm --filter @maple/<app>` 在子包之间串联命令。

## 2. 关键文件

- `package.json`：根工作区入口，声明 `private`、`packageManager`、`engines` 以及 `dev` / `build` / `typecheck` / `db:*` / `infra:*` / `deploy` 等跨包脚本。
- `pnpm-workspace.yaml`：定义 workspace 范围 `apps/*` + `packages/*`，并通过 `allowBuilds` 白名单放行原生二进制安装脚本，通过 `minimumReleaseAgeExclude` 豁免供应链冷却期检查。
- `pnpm-lock.yaml`：全局锁文件，锁定所有第三方包及内部 `@maple/shared` 的解析结果。
- `apps/api/package.json`：NestJS 后端，依赖 `@nestjs/*`、`prisma`、`pg`、`@aws-sdk/client-s3`、`sharp`、`@node-rs/argon2` 等。
- `apps/web/package.json`：Next.js 前端，依赖 `next`、`react`、`tailwindcss`、`@milkdown/*`、`mermaid`、`shadcn` 等。
- `apps/admin/package.json`：Vue + Vite 管理后台，依赖 `vue`、`vue-router`、`vite`。
- `packages/shared/package.json`：内部共享包 `@maple/shared`，仅依赖 `zod`，通过 `exports` 暴露 `dist/index.js` 与类型声明。
- `apps/*/Dockerfile`：构建镜像时显式 `COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./`，确保 `allowBuilds` 生效。

## 3. 架构与约定

### 3.1 包划分与命名
- 应用包统一位于 `apps/`，命名格式为 `@maple/<name>`（`@maple/api`、`@maple/web`、`@maple/admin`），且全部标记 `"private": true`，不发布到 npm。
- 共享契约包位于 `packages/shared`，名称 `@maple/shared`，通过 `files: ["dist"]` + `exports` 字段只发布编译产物，避免源码泄露。
- 应用包通过 `"@maple/shared": "workspace:*"` 引用共享包，由 pnpm workspace 自动解析到本地路径，无需真实发布。

### 3.2 版本策略
- 所有第三方依赖在各自 `package.json` 中声明**精确版本号**（如 `next: "16.4.6"`、`zod: "4.6.7"`、`@nestjs/core: "12.6.3"`），而非范围符号，保证可重现构建。
- 少数 UI 类依赖使用 `^` 前缀（如 `vue: ^3.5.24`、`vite: ^7.2.4`、`cn: ^0.5.2`、`shadcn: ^4.23.1`），其余均为精确版本。
- 根 `package.json` 中的 `typescript` 与 `@types/node` 被各子包重复声明（`apps/api`、`apps/web`、`apps/admin`、`packages/shared` 均使用 `typescript: "6.0.3"`、`@types/node: "22.20.7"`），未使用 hoist 或根集中声明的方式。

### 3.3 原生二进制与构建脚本白名单
`pnpm-workspace.yaml` 中的 `allowBuilds` 白名单明确列出允许执行安装脚本的包：
```
allowBuilds:
  '@node-rs/argon2': true
  '@prisma/client': true
  '@prisma/engines': true
  esbuild: true
  prisma: true
  sharp: true
```
这是仓库内对 pnpm 默认阻断原生构建行为的显式放宽，相关说明同时出现在 `apps/api/Dockerfile` 与 `apps/web/Dockerfile` 的注释中（"pnpm-workspace.yaml 必须进来：里面的 allowBuilds 决定 sharp / @node-rs/argon2 / ... 能否执行安装脚本"）。

### 3.4 供应链安全策略
`pnpm-workspace.yaml` 中配置了 `minimumReleaseAgeExclude`，豁免 `@aws-sdk/client-s3@3.1181.0` 的供应链冷却期检查，注释说明原因是“本项目锁定了这些较新的精确版本”。

### 3.5 构建与部署流程
- 根 `build` 脚本顺序执行：`pnpm --filter @maple/shared build && pnpm --filter @maple/api build && pnpm --filter @maple/web build && pnpm --filter @maple/admin build`，即先编译共享包，再依次构建 API、Web、Admin。
- `typecheck` 脚本先 `shared build` 再生成类型，再通过 `pnpm -r typecheck` 对所有包并行类型检查。
- Docker 镜像构建时把 `pnpm-lock.yaml` 和 `pnpm-workspace.yaml` 一起 COPY 进镜像，使 `allowBuilds` 在容器内同样生效。

## 4. 约定与约束

- **包管理器固定**：根 `package.json` 的 `packageManager: "pnpm@12.10.1"` 与 `engines.node >= 22.12` 要求开发者使用指定版本的 pnpm 与 Node.js。
- **Workspace 范围固定**：`pnpm-workspace.yaml` 的 `packages` 字段限定只有 `apps/*` 与 `packages/*` 下的目录会被纳入 workspace，新增包需在此注册。
- **内部包通过 `workspace:*` 引用**：`@maple/shared` 在所有应用包中以 `"@maple/shared": "workspace:*"` 引用，禁止直接写版本号。
- **精确版本优先**：绝大多数依赖使用精确版本号，避免语义化版本范围带来的不确定性。
- **原生构建需显式授权**：任何需要执行安装脚本的原生包必须加入 `pnpm-workspace.yaml` 的 `allowBuilds` 白名单，否则 pnpm 会拒绝安装（该规则由 pnpm 自身强制执行，并在 Dockerfile 注释中被文档化）。
- **供应链冷却期豁免需显式声明**：若引入的新包因版本过新被 pnpm 拒绝，需在 `minimumReleaseAgeExclude` 中按 `包名@版本` 形式添加豁免项。
- **共享包只发布 dist**：`packages/shared/package.json` 的 `files: ["dist"]` 与 `exports` 字段约束其发布内容仅为编译产物，源码不随包分发。
- **私有包不发布**：所有 `@maple/*` 包均标记 `"private": true`，不会推送到公共 registry。
- **Docker 构建必须包含 workspace 配置文件**：各 `apps/*/Dockerfile` 均显式 `COPY pnpm-workspace.yaml`，因为 `allowBuilds` 是构建期生效的配置，缺少它会导致原生包安装失败。

## 5. 未观察到的情况

仓库中未发现 `.npmrc`、`.yarnrc`、私有 registry 配置、`GOPRIVATE`、Go module 文件或 vendored 第三方源码（除 `node_modules` 外无 vendor 目录）。依赖来源为公共 npm registry，未见私有源或代理配置。
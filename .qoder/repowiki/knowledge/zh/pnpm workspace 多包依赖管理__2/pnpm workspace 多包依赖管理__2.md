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
    - docker-compose.yml
    - apps/api/package.json
    - apps/web/package.json
    - apps/admin/package.json
    - packages/shared/package.json
---

## 1. 使用的系统/工具

- **包管理器**：pnpm（根 `package.json` 中声明 `"packageManager": "pnpm@12.10.1"`，`.nvmrc` 固定 Node 版本为 `22`，根 `package.json` 的 `engines.node` 要求 `>=22.12`）。
- **工作区**：`pnpm-workspace.yaml` 将 `apps/*` 与 `packages/*` 纳入同一 workspace，根目录仅作为脚本编排层，不安装业务依赖。
- **锁文件**：根级 `pnpm-lock.yaml` 锁定所有包的精确版本，未使用 npm/yarn 锁文件或 vendor 目录。
- **私有包**：内部共享包 `@maple/shared` 通过 `workspace:*` 协议在 `apps/api`、`apps/web`、`apps/admin` 中引用，不发布到任何 registry。
- **构建期镜像源**：`docker-compose.yml` 中每个服务的 build args 都暴露 `NPM_REGISTRY`（默认 `https://registry.npmjs.org`），注释说明国内服务器可覆盖为 `https://registry.npmmirror.com`；Dockerfile 中通过该变量设置 pnpm/npm 源。

## 2. 关键文件

- 根：`package.json`（`dev` / `build` / `typecheck` / `db:*` / `infra:*` / `deploy` 等脚本统一用 `pnpm --filter @maple/<app>` 或 `pnpm -r` 调用）、`pnpm-workspace.yaml`、`pnpm-lock.yaml`、`.nvmrc`、`docker-compose.yml`。
- 应用：`apps/api/package.json`、`apps/web/package.json`、`apps/admin/package.json`。
- 共享包：`packages/shared/package.json`（`exports` 同时声明 `types` 与 `import`，`files: ["dist"]`，仅提供编译产物）。
- Prisma：`apps/api/prisma/schema.prisma` + `prisma/migrations/*.sql` + `migration_lock.toml`，数据库迁移由 `prisma migrate dev/deploy` 驱动。

## 3. 架构与约定

- **Monorepo 分层**：`apps/` 下三个独立应用（Next.js web、NestJS api、Vue admin），`packages/shared` 提供跨端类型与 Zod schema。应用之间不直接互相依赖，只通过 `@maple/shared` 耦合。
- **版本策略**：除少数 UI 类库（如 `vue`、`vite`、`shadcn`、`cn` 等使用 `^` 范围）外，核心运行时依赖（`next`、`@nestjs/*`、`zod`、`sharp`、`@aws-sdk/client-s3`、`pg`、`prisma` 等）全部使用**精确版本号**，并体现在 `pnpm-lock.yaml` 中。
- **原生二进制白名单**：`pnpm-workspace.yaml` 的 `allowBuilds` 显式允许 `@node-rs/argon2`、`@prisma/client`、`@prisma/engines`、`esbuild`、`prisma`、`sharp` 执行安装脚本，其余包默认阻断，避免意外编译原生模块。
- **供应链冷却豁免**：`minimumReleaseAgeExclude` 中列出 `@aws-sdk/client-s3@3.1181.0`，因为该较新版本被 pnpm 的 supply-chain 冷却机制拦截，项目选择显式豁免。
- **Node 版本约束**：`.nvmrc` 写 `22`，根 `package.json` 的 `engines.node` 写 `>=22.12`，两者共同约束开发环境。
- **数据库依赖**：PostgreSQL 16 + pgvector 0.8.5 + zhparser/SCWS 通过 `docker/postgres` 自建镜像编排（`docker-compose.yml`），RustFS 对象存储以官方镜像 `rustfs/rustfs:1.0.7` 运行，均通过 compose profile `app` 控制是否启动。

## 4. 约定与约束

- **Workspace 引用**：内部包统一使用 `"@maple/shared": "workspace:*"` 形式引用，禁止硬编码版本号。
- **脚本编排**：根 `package.json` 的 `scripts` 是唯一的入口，所有跨包操作通过 `pnpm --filter` 或 `pnpm -r` 分发，不在子包内重复定义顶层流程。
- **构建顺序**：根 `build` 脚本按 `shared → api → web → admin` 顺序执行，保证 `@maple/shared` 先被 `tsc` 编译。
- **TypeScript 校验**：根 `typecheck` 先 `pnpm --filter @maple/shared build` 再 `pnpm -r typecheck`，确保类型检查依赖已产出。
- **Prisma 命令**：`apps/api/package.json` 中 `prisma.seed` 指向 `tsx prisma/seed.ts`，`db:migrate` / `db:deploy` / `db:seed` 分别映射到对应 CLI 命令。
- **容器化构建源**：`docker-compose.yml` 中 `api`、`web`、`admin` 三个服务均在 build args 传入 `NPM_REGISTRY`，默认 `https://registry.npmjs.org`，注释明确说明国内环境可替换为 `https://registry.npmmirror.com`。
- **环境变量强制校验**：compose 中大量使用 `${VAR:?message}` 语法，缺失时直接报错退出，避免静默回退到不安全默认值（如 `S3_ACCESS_KEY`、`POSTGRES_PASSWORD`、`ADMIN_USERNAME` 等）。
- **数据持久化**：所有持久化数据（postgres、rustfs、日志）bind mount 到宿主机 `DATA_DIR`（默认 `~/mosaic/data`），不使用命名卷，以便整体拷贝备份。
- **平台与镜像命名空间**：`COMPOSE_PROJECT_NAME`、`IMAGE_NAMESPACE`、`DOCKER_PLATFORM` 三个环境变量控制 compose 项目名、镜像前缀和构建目标平台（默认 `linux/arm64`），生产部署需显式设为 `linux/amd64`。
- **无 vendoring**：仓库未使用 `vendor/`、`third_party/` 等第三方源码快照策略，所有依赖通过 pnpm 从 registry 解析并写入 `pnpm-lock.yaml`。

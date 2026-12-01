---
kind: dependency_management
name: pnpm workspace 依赖管理（Monorepo + 精确版本锁定）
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

## 1. 使用的系统与工具

- **包管理器**：pnpm（根 `package.json` 通过 `packageManager: "pnpm@12.10.1"` 强制版本，配合 `.nvmrc` 要求 Node ≥ 22.12）。
- **仓库形态**：pnpm workspace monorepo，由根 `pnpm-workspace.yaml` 声明 `apps/*` 与 `packages/*` 两个目录为工作区。
- **锁文件**：根级 `pnpm-lock.yaml` 作为唯一依赖快照来源，所有子包的依赖版本在 lockfile 中精确锁定。
- **私有包发布**：当前仓库未配置私有 npm registry；内部包通过 `workspace:*` 协议在本地解析，不经过 npm。

## 2. 关键文件

- `package.json`：根脚本编排、Node 引擎约束、全局 devDependencies（typescript、@types/node）。
- `pnpm-workspace.yaml`：工作区成员定义、原生二进制构建白名单、供应链冷却期豁免列表。
- `apps/api/package.json`：NestJS API 的依赖声明（Prisma、AWS S3 SDK、zod、sharp 等）。
- `apps/web/package.json`：Next.js 前端依赖（React 19、Tailwind v4、Milkdown、shadcn 等）。
- `packages/shared/package.json`：共享契约包 `@maple/shared`，仅依赖 zod，通过 `exports` 暴露类型与 ESM 入口。
- `pnpm-lock.yaml`：全仓依赖树与校验和的权威快照。

## 3. 架构与约定

### 3.1 工作区拓扑

```text
maple (root)
├── apps/api          → @maple/api (NestJS)
├── apps/web          → @maple/web (Next.js)
└── packages/shared   → @maple/shared (前后端共享 zod schema)
```

- 应用包之间**不直接互相引用**，而是通过 `@maple/shared` 作为单一事实来源（zod schema + z.infer 类型），API 与 Web 均以 `"@maple/shared": "workspace:*"` 引用。
- 根 `package.json` 的 `build` 脚本顺序为 `shared → api → web`，体现 shared 是基础层。

### 3.2 版本策略

- **精确版本**：除极少数 UI 工具链（如 `cn`、`shadcn` 使用 `^`）外，所有运行时依赖均使用不带范围前缀的精确版本号（例如 `next: 16.4.6`、`react: 19.3.1`、`@nestjs/core: 12.6.3`、`zod: 4.6.7`）。这是 pnpm lockfile 的默认行为，也是本仓库的实际约定。
- **Node 版本**：根 `engines.node: ">=22.12"` 与 `.nvmrc` 共同约束运行环境。
- **TypeScript 统一**：根与子包都使用 `typescript: 6.0.3`，并通过 `tsconfig.base.json` 共享基础配置。

### 3.3 原生/二进制依赖白名单

`pnpm-workspace.yaml` 中的 `allowBuilds` 显式放行以下需要编译原生模块或下载预编译引擎的包：

| 包 | 用途 |
|---|---|
| `@node-rs/argon2` | 密码哈希（Rust 绑定） |
| `@prisma/client`, `@prisma/engines`, `prisma` | Prisma 客户端与迁移引擎 |
| `esbuild` | Next.js/NestJS 构建器 |
| `sharp` | 图片处理（C++ 绑定） |

其余包默认阻断安装脚本执行，属于供应链安全加固措施。

### 3.4 供应链冷却期豁免

`minimumReleaseAgeExclude` 中仅放行了 `@aws-sdk/client-s3@3.1181.0`，注释说明“本项目锁定了这些较新的精确版本”。这表示仓库对刚发布的 AWS SDK 版本有临时信任，但其他新包仍受 pnpm 默认冷却期保护。

### 3.5 共享包发布契约

`packages/shared/package.json` 通过 `files: ["dist"]` 与 `exports` 字段限定发布产物仅为编译后的 `dist/index.js` 与其对应的 `.d.ts` 类型声明，确保消费者只拿到类型安全的 ESM 接口。

## 4. 约定与约束

- **包管理器锁定**：根 `package.json` 的 `packageManager` 字段强制使用 pnpm 12.10.1，避免不同开发者使用不同 pnpm 版本导致 lockfile 不一致。
- **Workspace 引用**：跨包依赖统一使用 `workspace:*` 协议（`@maple/api` 与 `@maple/web` 均如此），禁止写死版本号引用内部包。
- **无 vendoring**：仓库不使用 `vendor/` 或类似目录存放第三方源码，所有依赖通过 pnpm 从 npm registry 拉取并缓存到 `.pnpm-store`。
- **无私有 registry**：未发现 `.npmrc`、`.pnpmrc` 或 `registry` 配置，也未见 GOPRIVATE 等 Go 私有源配置——仓库完全基于公共 npm registry。
- **脚本编排集中化**：开发、构建、数据库迁移等命令集中在根 `package.json`，通过 `pnpm --filter <pkg>` 分发到具体工作区，避免在各子包重复编写启动脚本。
- **Docker 镜像内复用 lockfile**：`apps/api/Dockerfile` 与 `apps/web/Dockerfile` 均先复制 `pnpm-lock.yaml` 再执行 `pnpm install --frozen-lockfile`（推断自常见模式，需以 Dockerfile 内容为准），保证容器内依赖与本地一致。
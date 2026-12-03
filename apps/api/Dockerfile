# syntax=docker/dockerfile:1

# =============================================================================
# Mosaic API 生产镜像（多阶段，linux/arm64 / linux/amd64 均可构建）
#
#   base       node:22-bookworm-slim + corepack 锁定 pnpm 12.10.1（对齐 packageManager）
#   manifests  只拷 workspace 清单，让「依赖层」与「源码层」解耦，改代码不重装依赖
#   deps       构建期全量依赖（含 devDependencies），仅用于编译，不进最终镜像
#   build      prisma generate → @maple/shared → @maple/api（顺序不可颠倒）
#   prod-deps  仅生产依赖 + Prisma CLI（迁移所需），供 runtime 直接拷贝
#   runtime    非 root（uid 1001），启动先 migrate deploy 再 node dist/main.js
#
# 构建（仓库根目录）：
#   docker build --platform linux/arm64 -f apps/api/Dockerfile -t maple/api:verify .
# =============================================================================

ARG NODE_IMAGE=node:22-bookworm-slim
ARG PNPM_VERSION=12.10.1
# npm 源可覆盖：国内云服务器现场构建时传
#   --build-arg NPM_REGISTRY=https://registry.npmmirror.com
# 影响 corepack 下载 pnpm、pnpm install 拉包，以及 sharp / @node-rs/argon2
# 的预编译二进制（它们以 npm 包形式分发）。
# 不影响 Prisma 引擎（走 binaries.prisma.sh，需另行处理）。
ARG NPM_REGISTRY=https://registry.npmjs.org

# -----------------------------------------------------------------------------
# base：Node 22 + 固定版本 pnpm
#   - CI=1 让 pnpm 以非交互模式运行（不弹 approve-builds 交互）
#   - store 指到 /pnpm/store，配合 cache mount 让不同阶段复用同一份包缓存
#   - openssl 必须显式装：bookworm-slim 不带 openssl CLI，@prisma/engines 检测不到
#     版本会退到 openssl-1.1.x 引擎（bookworm 没有 libssl1.1，迁移时会直接报错）
# -----------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS base
ARG PNPM_VERSION
ARG NPM_REGISTRY
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=1 \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    COREPACK_NPM_REGISTRY=${NPM_REGISTRY} \
    npm_config_registry=${NPM_REGISTRY} \
    npm_config_store_dir=/pnpm/store \
    npm_config_update_notifier=false \
    npm_config_fund=false
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl \
 && rm -rf /var/lib/apt/lists/*
RUN corepack enable \
 && { corepack prepare "pnpm@${PNPM_VERSION}" --activate \
      || { echo '[base] corepack 下载 pnpm 失败，重试一次'; sleep 5; corepack prepare "pnpm@${PNPM_VERSION}" --activate; }; } \
 && pnpm --version \
 && node --version \
 && openssl version
WORKDIR /app

# -----------------------------------------------------------------------------
# manifests：只有清单文件
#   pnpm-workspace.yaml 必须进来：里面的 allowBuilds 决定 sharp / @node-rs/argon2 /
#   prisma 的原生安装脚本能否执行；缺了它 pnpm 会「忽略构建脚本」，运行期才开始报错。
#   apps/web 的清单也拷（只为让 --frozen-lockfile 的 importer 校验完整），不装它的依赖。
# -----------------------------------------------------------------------------
FROM base AS manifests
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json ./apps/api/package.json
COPY apps/web/package.json ./apps/web/package.json
COPY apps/admin/package.json ./apps/admin/package.json
COPY packages/shared/package.json ./packages/shared/package.json

# -----------------------------------------------------------------------------
# deps：构建期依赖
#   --filter "@maple/api..." 只装 api 及其 workspace 依赖（不拉 next/react）
#   --filter "maple" 额外带上根工具链（typescript / @types/node，tsc 从根 .bin 解析）
# -----------------------------------------------------------------------------
FROM manifests AS deps
ENV NODE_ENV=development
RUN --mount=type=cache,id=maple-pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir=/pnpm/store \
      --filter "@maple/api..." --filter "maple"

# -----------------------------------------------------------------------------
# build：编译产物
#   1) prisma generate 必须在 tsc 之前：schema.prisma 的 generator 输出到
#      apps/api/src/generated/prisma（TypeScript 源码），tsc 的 include 是 src/**/*.ts，
#      先生成再编译，client 才会被一起编译进 dist/generated。
#   2) shared 必须在 api 之前：api 通过 @maple/shared 的 exports 读 packages/shared/dist。
#   DATABASE_URL 只是占位（generate 不连库），避免 prisma.config.ts 的 env() 取值失败。
# -----------------------------------------------------------------------------
FROM deps AS build
ENV NODE_ENV=development \
    PRISMA_HIDE_UPDATE_MESSAGE=1 \
    CHECKPOINT_DISABLE=1 \
    DATABASE_URL="postgresql://build:build@127.0.0.1:5432/build?schema=public"
COPY packages/shared ./packages/shared
COPY apps/api ./apps/api
RUN pnpm --filter @maple/api exec prisma generate
RUN pnpm --filter @maple/shared build
RUN pnpm --filter @maple/api build
RUN test -f apps/api/dist/main.js \
 && test -f apps/api/dist/generated/prisma/client.js \
 && test -f packages/shared/dist/index.js

# -----------------------------------------------------------------------------
# prod-deps：仅生产依赖
#   Prisma CLI 在 apps/api/package.json 是 devDependency，但运行期要跑
#   `prisma migrate deploy`。--lockfile-only 只改【镜像内】的清单与锁文件
#   （仓库源码不动），把 prisma 提升为生产依赖；否则 --prod 安装会把它跳过。
#   CI=1 默认带 frozen-lockfile，pnpm add 会静默 “Already up to date” 什么都不做，
#   所以这一步必须清掉 CI。版本从 package.json 现取，避免与源码漂移。
# -----------------------------------------------------------------------------
FROM manifests AS prod-deps
ENV NODE_ENV=production \
    npm_config_production=true
RUN --mount=type=cache,id=maple-pnpm-store,target=/pnpm/store \
    PRISMA_CLI_VERSION="$(node -p "require('./apps/api/package.json').devDependencies.prisma")" \
 && env CI= pnpm add --filter @maple/api --save-prod --save-exact --lockfile-only \
      --store-dir=/pnpm/store "prisma@${PRISMA_CLI_VERSION}"
# 只装 @maple/api 及其 workspace 依赖的生产依赖树（不含 devDependencies）
RUN --mount=type=cache,id=maple-pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod --store-dir=/pnpm/store \
      --filter "@maple/api..." \
 && ./apps/api/node_modules/.bin/prisma --version

# -----------------------------------------------------------------------------
# runtime：最小运行面
#   - 只带 node_modules（生产依赖）+ dist + prisma 目录（schema / migrations）
#   - 非 root：uid/gid 1001，HOME 可写（Prisma CLI 需要临时目录）
# -----------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    PORT=3001 \
    PRISMA_HIDE_UPDATE_MESSAGE=1 \
    CHECKPOINT_DISABLE=1 \
    NODE_OPTIONS=--enable-source-maps
RUN groupadd --gid 1001 maple \
 && useradd --uid 1001 --gid maple --create-home --home-dir /home/maple \
      --shell /usr/sbin/nologin maple \
 && apt-get update \
 && apt-get install -y --no-install-recommends openssl \
 && rm -rf /var/lib/apt/lists/*
ENV HOME=/home/maple
WORKDIR /app

# 生产依赖树（含 pnpm 的 .pnpm 符号链接布局，整目录拷贝保持相对链接有效）
COPY --from=prod-deps --chown=1001:1001 /app/ ./
# 编译产物：api dist（含 dist/generated/prisma）+ shared dist
COPY --from=build --chown=1001:1001 /app/packages/shared/dist ./packages/shared/dist
COPY --from=build --chown=1001:1001 /app/apps/api/dist ./apps/api/dist
# 迁移所需：prisma.config.ts（schema / migrations 路径来源）+ prisma 目录
COPY --from=build --chown=1001:1001 /app/apps/api/prisma.config.ts ./apps/api/prisma.config.ts
COPY --from=build --chown=1001:1001 /app/apps/api/prisma ./apps/api/prisma

# prisma.config.ts 用相对路径定位 prisma/schema.prisma 与 prisma/migrations，
# 因此工作目录必须是 apps/api；node dist/main.js 也从这里解析 @maple/shared。
WORKDIR /app/apps/api
USER 1001:1001

EXPOSE 3001

# 不装 curl：直接用 node fetch 打 /api/health。
# 只看 status=ok（API 自身可用）；storage=down 不触发重启——重启修不好 S3，
# 交给监控告警，避免容器无限重启。
HEALTHCHECK --interval=30s --timeout=5s --start-period=45s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3001)+'/api/health').then(r=>{if(!r.ok)process.exit(1);return r.json()}).then(j=>{if(!j||j.status!=='ok')process.exit(1)}).catch(()=>process.exit(1))"

# 启动：迁移失败必须让容器以非 0 退出（set -e 直接终止，绝不带病启动），
# 迁移成功后才 exec 到 node（exec 保证 PID 1 是 node，SIGTERM 能正常优雅退出）。
CMD ["sh", "-c", "set -e; echo '[entrypoint] prisma migrate deploy'; ./node_modules/.bin/prisma migrate deploy; echo '[entrypoint] migrations ok, starting api on port '${PORT}; exec node dist/main.js"]

# syntax=docker/dockerfile:1

# =============================================================================
# Mosaic Web 生产镜像（Next.js standalone，多阶段）
#
#   base       node:22-bookworm-slim + corepack 锁定 pnpm 12.10.1（对齐 packageManager）
#   manifests  只拷 workspace 清单，依赖层与源码层解耦
#   deps       构建期全量依赖（含 devDependencies：typescript / @types）
#   build      编译 @maple/shared → next build（产出 .next/standalone）
#   runtime    只带 standalone + .next/static + public，非 root（uid 1001）
#
# 注意：
#   - NEXT_PUBLIC_SITE_URL 会在 next build 时「烘焙」进客户端产物与 metadata，
#     因此必须用 ARG 在构建期传入；运行期再改无效。
#   - next.config.ts 的 rewrites 同样是构建期固化的（destination 写进
#     routes-manifest.json），所以 API_INTERNAL_URL 也必须在构建期传给 next build；
#     运行期同名变量只影响服务端 RSC 直连（lib/api/server.ts）。
#   - 构建上下文是仓库根目录（monorepo）：
#     docker build --platform linux/arm64 -f apps/web/Dockerfile \
#       --build-arg NEXT_PUBLIC_SITE_URL=http://localhost:3000 -t maple/web .
# =============================================================================

ARG NODE_IMAGE=node:22-bookworm-slim
ARG PNPM_VERSION=12.10.1
# npm 源可覆盖：国内云服务器现场构建时传
#   --build-arg NPM_REGISTRY=https://registry.npmmirror.com
# 影响 corepack 下载 pnpm、pnpm install 拉包，以及 sharp 的预编译二进制。
ARG NPM_REGISTRY=https://registry.npmjs.org

# -----------------------------------------------------------------------------
# base：Node 22 + 固定版本 pnpm
#   CI=1 让 pnpm 以非交互模式运行（不弹 approve-builds）
#   store 指到 /pnpm/store，配合 cache mount 与 API 镜像复用同一份包缓存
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
    npm_config_fund=false \
    NEXT_TELEMETRY_DISABLED=1
RUN corepack enable \
 && { corepack prepare "pnpm@${PNPM_VERSION}" --activate \
      || { echo '[base] corepack 下载 pnpm 失败，重试一次'; sleep 5; corepack prepare "pnpm@${PNPM_VERSION}" --activate; }; } \
 && pnpm --version \
 && node --version
WORKDIR /app

# -----------------------------------------------------------------------------
# manifests：只有清单文件
#   pnpm-workspace.yaml 必须进来：allowBuilds 决定 sharp 等原生包能否执行安装脚本。
#   apps/api 的清单也拷：--frozen-lockfile 会校验锁文件里全部 importer。
# -----------------------------------------------------------------------------
FROM base AS manifests
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/web/package.json ./apps/web/package.json
COPY apps/api/package.json ./apps/api/package.json
COPY apps/admin/package.json ./apps/admin/package.json
COPY packages/shared/package.json ./packages/shared/package.json

# -----------------------------------------------------------------------------
# deps：构建期依赖
#   --filter "@maple/web..." 只装 web 及其 workspace 依赖（不拉 @nestjs/* / prisma）
#   --filter "maple" 额外带上根工具链（typescript / @types/node，tsc 从根 .bin 解析）
# -----------------------------------------------------------------------------
FROM manifests AS deps
ENV NODE_ENV=development
RUN --mount=type=cache,id=maple-pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir=/pnpm/store \
      --filter "@maple/web..." --filter "maple"

# -----------------------------------------------------------------------------
# build：编译 shared → next build
#   shared 必须先构建：web 通过 @maple/shared 的 exports 读 packages/shared/dist。
#   next.config.ts 里 output: 'standalone' + outputFileTracingRoot 指向仓库根，
#   产物因此是 standalone/apps/web/server.js（monorepo 目录结构）。
# -----------------------------------------------------------------------------
FROM deps AS build
ARG NEXT_PUBLIC_SITE_URL=http://localhost:3000
ARG API_INTERNAL_URL=http://api:3001
ENV NODE_ENV=production \
    NEXT_PUBLIC_SITE_URL=${NEXT_PUBLIC_SITE_URL} \
    API_INTERNAL_URL=${API_INTERNAL_URL}
COPY packages/shared ./packages/shared
COPY apps/web ./apps/web
RUN pnpm --filter @maple/shared build
RUN --mount=type=cache,id=maple-next-cache,target=/app/apps/web/.next/cache \
    pnpm --filter @maple/web build
# public 目录当前不存在：建空目录让 runtime 的 COPY 路径恒定（不失败）
RUN mkdir -p apps/web/public \
 && test -f apps/web/.next/standalone/apps/web/server.js \
 && test -d apps/web/.next/static \
 && test -f packages/shared/dist/index.js

# -----------------------------------------------------------------------------
# runtime：最小运行面
#   standalone 已内联 web 的服务端依赖与打包后的 @maple/shared，无需再装 node_modules。
#   static / public 不会被 standalone 自动包含，必须按 Next 官方要求手动拷贝。
# -----------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    NEXT_TELEMETRY_DISABLED=1
RUN groupadd --gid 1001 maple \
 && useradd --uid 1001 --gid maple --create-home --home-dir /home/maple \
      --shell /usr/sbin/nologin maple
ENV HOME=/home/maple
WORKDIR /app

# monorepo standalone：/app/apps/web/server.js + /app/node_modules + /app/apps/web/node_modules
COPY --from=build --chown=1001:1001 /app/apps/web/.next/standalone ./
COPY --from=build --chown=1001:1001 /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=1001:1001 /app/apps/web/public ./apps/web/public

WORKDIR /app/apps/web
USER 1001:1001

EXPOSE 3000

# 不装 curl：node fetch 打首页，只认 200（首页是动态页，API 不可达时也会降级渲染 200）
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/').then(r=>{if(r.status!==200)process.exit(1)}).catch(()=>process.exit(1))"

# standalone 入口；server.js 读取 PORT / HOSTNAME
CMD ["node", "server.js"]

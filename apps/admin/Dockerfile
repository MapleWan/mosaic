# syntax=docker/dockerfile:1

# =============================================================================
# Maple Admin 生产镜像（Vue3 + Vite 静态产物，nginx 托管并反代 /api）
#
#   base       node:22-bookworm-slim + corepack 锁定 pnpm 12.10.1（对齐 packageManager）
#   manifests  只拷 workspace 清单，依赖层与源码层解耦
#   deps       构建期全量依赖
#   build      编译 @maple/shared → vite build（产出 apps/admin/dist）
#   runtime    nginx:alpine 静态托管 + /api 反代到 api:3001
#
# 注意：
#   - VITE_SITE_URL 在 vite build 时烘焙进客户端产物（主站预览链接），构建期传入；
#   - /api 反代目标写死容器服务名 api，admin 与 api 同 compose 网络；
#   - 构建上下文是仓库根目录（monorepo）。
# =============================================================================

ARG NODE_IMAGE=node:22-bookworm-slim
ARG PNPM_VERSION=12.10.1
ARG NPM_REGISTRY=https://registry.npmjs.org

# -----------------------------------------------------------------------------
# base：Node 22 + 固定版本 pnpm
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
RUN corepack enable \
 && { corepack prepare "pnpm@${PNPM_VERSION}" --activate \
      || { echo '[base] corepack 下载 pnpm 失败，重试一次'; sleep 5; corepack prepare "pnpm@${PNPM_VERSION}" --activate; }; } \
 && pnpm --version \
 && node --version
WORKDIR /app

# -----------------------------------------------------------------------------
# manifests：只有清单文件（--frozen-lockfile 会校验锁文件里全部 importer）
# -----------------------------------------------------------------------------
FROM base AS manifests
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/admin/package.json ./apps/admin/package.json
COPY apps/web/package.json ./apps/web/package.json
COPY apps/api/package.json ./apps/api/package.json
COPY packages/shared/package.json ./packages/shared/package.json

# -----------------------------------------------------------------------------
# deps：只装 admin 及其 workspace 依赖 + 根工具链
# -----------------------------------------------------------------------------
FROM manifests AS deps
ENV NODE_ENV=development
RUN --mount=type=cache,id=maple-pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir=/pnpm/store \
      --filter "@maple/admin..." --filter "maple"

# -----------------------------------------------------------------------------
# build：shared → vite build
# -----------------------------------------------------------------------------
FROM deps AS build
ARG VITE_SITE_URL=http://localhost:3000
ENV NODE_ENV=production \
    VITE_SITE_URL=${VITE_SITE_URL}
COPY packages/shared ./packages/shared
COPY apps/admin ./apps/admin
RUN pnpm --filter @maple/shared build
RUN pnpm --filter @maple/admin build
RUN test -f apps/admin/dist/index.html

# -----------------------------------------------------------------------------
# runtime：nginx 静态托管 + /api 反代
# -----------------------------------------------------------------------------
FROM nginx:1.29-alpine AS runtime
COPY --from=build /app/apps/admin/dist /usr/share/nginx/html
COPY apps/admin/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1/ || exit 1
CMD ["nginx", "-g", "daemon off;"]

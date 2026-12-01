# syntax=docker/dockerfile:1
#
# Mosaic PostgreSQL 镜像
#   = pgvector/pgvector:pg16（基底已内置 vector 0.8.5）
#   + SCWS 1.2.3（中文分词引擎）
#   + zhparser 2.4（PostgreSQL 中文解析器，固定 commit）
#
# 为什么以 pgvector/pgvector:pg16 为基底
#   - 与官方 postgres:16 同源（Debian 12 bookworm + PGDG 源），docker-entrypoint.sh 行为一致；
#   - 已内置 vector 0.8.5，无需重复编译；
#   - 已内置 contrib（含 pg_trgm），运行时不必再装 postgresql-contrib。
#
# 为什么固定 zhparser commit
#   计划 §11/§14：固定 21ee29212e9f3b3c34bafb096e184f26c84111b5。master 会漂移，
#   V2.3 tag 存在 64 位指针截断 bug，都禁用。该 commit 的 control 版本为 2.4。
#
# 为什么 SCWS 有两条下载路径
#   xunsearch.com 是单点源，构建期失败时自动回退 GitHub 1.2.3 tag。GitHub 源码不含
#   configure，需走 autoreconf（因此 builder 里装了 autoconf/automake/libtool）。

ARG PGVECTOR_TAG=pg16
ARG PG_MAJOR=16
# GitHub 下载源可覆盖：国内云服务器直连 codeload.github.com 常年超时，
# 传 --build-arg GITHUB_CODELOAD_BASE=https://ghproxy.net/https://codeload.github.com
# 走镜像加速；或直接用 BuildKit 预定义代理 ARG：
#   --build-arg HTTPS_PROXY=http://127.0.0.1:7890 --build-arg HTTP_PROXY=http://127.0.0.1:7890
ARG GITHUB_CODELOAD_BASE=https://codeload.github.com
# Debian 源可覆盖（带协议）：--build-arg DEBIAN_MIRROR=https://mirrors.aliyun.com
# 留空则用基底镜像自带的官方源。
ARG DEBIAN_MIRROR=

# ============================================================================
# 阶段一：builder —— 编译 SCWS 与 zhparser
# ============================================================================
FROM pgvector/pgvector:${PGVECTOR_TAG} AS builder

ARG PG_MAJOR
ARG SCWS_VERSION=1.2.3
ARG ZHPARSER_SHA=21ee29212e9f3b3c34bafb096e184f26c84111b5
ARG GITHUB_CODELOAD_BASE
ARG DEBIAN_MIRROR

SHELL ["/bin/bash", "-o", "pipefail", "-c"]
ENV DEBIAN_FRONTEND=noninteractive

# autoconf/automake/libtool 仅服务于 SCWS 的 GitHub 回退路径，会在本阶段丢弃，不进最终镜像。
# DEBIAN_MIRROR 非空时先把官方源换成本地/镜像源，再 update（国内加速）。
RUN set -eux; \
    if [ -n "${DEBIAN_MIRROR}" ]; then \
      for f in /etc/apt/sources.list /etc/apt/sources.list.d/debian.sources /etc/apt/sources.list.d/debian.list; do \
        [ -f "$f" ] || continue; \
        sed -i -E "s#https?://[A-Za-z0-9.-]+#${DEBIAN_MIRROR}#g" "$f"; \
      done; \
    fi; \
    apt-get update \
 && apt-get install -y --no-install-recommends \
      build-essential \
      ca-certificates \
      curl \
      bzip2 \
      pkg-config \
      autoconf \
      automake \
      libtool \
      postgresql-server-dev-${PG_MAJOR} \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /usr/src/build

# ---- SCWS 1.2.3 ------------------------------------------------------------
# 主路径：https://www.xunsearch.com/scws/down/scws-1.2.3.tar.bz2（自带 configure 的发行包）
# 回退路径：https://codeload.github.com/hightman/scws/tar.gz/refs/tags/1.2.3
#           （源码树无 configure，需 autoreconf -fi 生成；这是计划 §14 的备选方案）
RUN set -eux; \
    archive="scws-${SCWS_VERSION}.tar.bz2"; \
    if curl -fsSL --retry 3 --retry-delay 2 -o "${archive}" \
         "https://www.xunsearch.com/scws/down/scws-${SCWS_VERSION}.tar.bz2"; then \
      echo "SCWS: fetched from xunsearch.com (primary source)"; \
    else \
      echo "SCWS: xunsearch.com failed, fallback to GitHub tag ${SCWS_VERSION}"; \
      curl -fsSL --retry 3 --retry-delay 2 -o "${archive}" \
        "${GITHUB_CODELOAD_BASE}/hightman/scws/tar.gz/refs/tags/${SCWS_VERSION}"; \
    fi; \
    mkdir -p scws; \
    tar -xf "${archive}" -C scws --strip-components=1; \
    cd scws; \
    if [ ! -x ./configure ]; then \
      echo "SCWS: configure missing (GitHub source), running autoreconf -fi"; \
      autoreconf -fi; \
    fi; \
    ./configure --prefix=/usr/local; \
    make -j"$(nproc)"; \
    make install

# ---- zhparser（固定 commit） -----------------------------------------------
# make install 会按 PGXS 规则写入：
#   $pkglibdir/zhparser.so
#   $sharedir/extension/zhparser.control + zhparser--*.sql
#   $sharedir/tsearch_data/dict.utf8.xdb + rules.utf8.ini（DATA_TSEARCH）
RUN set -eux; \
    curl -fsSL --retry 3 --retry-delay 2 -o zhparser.tar.gz \
      "${GITHUB_CODELOAD_BASE}/amutu/zhparser/tar.gz/${ZHPARSER_SHA}"; \
    mkdir -p zhparser; \
    tar -xzf zhparser.tar.gz -C zhparser --strip-components=1; \
    cd zhparser; \
    make SCWS_HOME=/usr/local -j"$(nproc)"; \
    make install SCWS_HOME=/usr/local

# 构建期断言：产物齐全，且 .so 能解析到 libscws
RUN set -eux; \
    test -f "$(pg_config --pkglibdir)/zhparser.so"; \
    test -f "$(pg_config --sharedir)/extension/zhparser.control"; \
    test -f "$(pg_config --sharedir)/tsearch_data/dict.utf8.xdb"; \
    test -f "$(pg_config --sharedir)/tsearch_data/rules.utf8.ini"; \
    ls -l /usr/local/lib/libscws*; \
    ldd "$(pg_config --pkglibdir)/zhparser.so" | grep -q libscws

# ============================================================================
# 阶段二：runtime —— 只带运行时必需文件
# ============================================================================
FROM pgvector/pgvector:${PGVECTOR_TAG} AS runtime

ARG PG_MAJOR

# pg_trgm 已随基底镜像的 postgresql-${PG_MAJOR}（含 contrib）提供，
# 这里用断言代替 postgresql-contrib 补装，避免无谓增大镜像。
# 若哪天基底裁剪了 contrib，断言会先失败，再按计划补装 postgresql-contrib-${PG_MAJOR}。
RUN set -eux; \
    test -f "$(pg_config --sharedir)/extension/pg_trgm.control"; \
    test -f "$(pg_config --pkglibdir)/pg_trgm.so"

# SCWS 动态库：只拷真实文件，再手工重建 soname 链接。
# 不能直接用 `COPY /usr/local/lib/libscws.so*`：BuildKit 通配符 COPY 会把符号链接解引用成
# 三份 176KB 实文件，并让 ldconfig 报 "libscws.so.1 is not a symbolic link"。
# SCWS 1.2.3 的 libtool -version-info 是 2:0:1，产物名为 libscws.so.1.1.0；
# 若日后升级 SCWS 版本，这里会 COPY 失败并强制重新确认 soname，不会静默出错。
COPY --from=builder /usr/local/lib/libscws.so.1.1.0 /usr/local/lib/libscws.so.1.1.0

# zhparser 扩展本体
COPY --from=builder /usr/lib/postgresql/${PG_MAJOR}/lib/zhparser.so /usr/lib/postgresql/${PG_MAJOR}/lib/zhparser.so

COPY --from=builder /usr/share/postgresql/${PG_MAJOR}/extension/zhparser.control \
                    /usr/share/postgresql/${PG_MAJOR}/extension/zhparser.control

COPY --from=builder /usr/share/postgresql/${PG_MAJOR}/extension/zhparser--*.sql \
                    /usr/share/postgresql/${PG_MAJOR}/extension/

# zhparser 固定从 $sharedir/tsearch_data/ 读取词典（zhparser.c: get_share_path + tsearch_data）
COPY --from=builder /usr/share/postgresql/${PG_MAJOR}/tsearch_data/dict.utf8.xdb \
                    /usr/share/postgresql/${PG_MAJOR}/tsearch_data/dict.utf8.xdb

COPY --from=builder /usr/share/postgresql/${PG_MAJOR}/tsearch_data/rules.utf8.ini \
                    /usr/share/postgresql/${PG_MAJOR}/tsearch_data/rules.utf8.ini

RUN set -eux; \
    ln -sfn libscws.so.1.1.0 /usr/local/lib/libscws.so.1; \
    ln -sfn libscws.so.1 /usr/local/lib/libscws.so; \
    echo "/usr/local/lib" > /etc/ld.so.conf.d/scws.conf; \
    ldconfig; \
    ldconfig -p | grep -q libscws.so; \
    test -f "$(pg_config --sharedir)/extension/vector.control"; \
    test -f "$(pg_config --sharedir)/extension/zhparser.control"; \
    test -f "$(pg_config --pkglibdir)/zhparser.so"; \
    chmod 0644 /usr/local/lib/libscws.so.1.1.0 \
                /usr/share/postgresql/${PG_MAJOR}/tsearch_data/dict.utf8.xdb \
                /usr/share/postgresql/${PG_MAJOR}/tsearch_data/rules.utf8.ini; \
    chmod 0755 /usr/lib/postgresql/${PG_MAJOR}/lib/zhparser.so

# 说明：不设置 ENTRYPOINT/CMD，沿用 pgvector/pgvector 基底的 docker-entrypoint.sh，
# 这样 POSTGRES_USER（superuser）既能在 initdb 阶段执行 initdb.d，也能被 db-init 服务复用。

---
trigger: always_on
---
当需要fetch github相关的资源的时候，需要使用如下代理
export https_proxy=http://127.0.0.1:7890 http_proxy=http://127.0.0.1:7890 all_proxy=http://127.0.0.1:7890

## 常见需要走代理的开发资源域名（本项目实际会用到）

### 代码托管
- github.com / api.github.com / raw.githubusercontent.com / codeload.github.com / objects.githubusercontent.com
- gitlab.com / bitbucket.org

### 包管理器
- npm / pnpm：registry.npmjs.org / npmjs.com（境内可切 npmmirror.com 免代理）
- yarn：registry.yarnpkg.com
- PyPI：pypi.org / files.pythonhosted.org
- Rust：crates.io / static.crates.io / static.rust-lang.org
- Maven Central：repo.maven.apache.org / repo1.maven.org
- Homebrew：formulae.brew.sh / ghcr.io（brew 从 GHCR 拉 bottle）

### 容器镜像
- hub.docker.com / registry-1.docker.io / auth.docker.io / production.cloudflare.docker.com
- ghcr.io（GitHub Container Registry）
- quay.io

### 前端 / CDN / 字体
- unpkg.com / cdn.jsdelivr.net（境内不稳，走代理更稳）
- cdnjs.cloudflare.com
- fonts.googleapis.com / fonts.gstatic.com
- esm.sh / skypack.dev

### 移动端（app/ 目录 Expo + React Native Android）
- Expo / EAS：expo.dev / api.expo.dev / exp.host / *.cloudfront.net（OTA 与 prebuild 产物）
- Android 构建：dl.google.com / maven.google.com / services.gradle.org / plugins.gradle.org
- Apple：developer.apple.com / swcdn.apple.com / swscan.apple.com
- React Native release zip：从 github.com/facebook/react-native 下载，同样需要代理

### 后端 / 数据库工具（server/ 目录 NestJS + Prisma）
- Prisma engine：binaries.prisma.sh（首次 prisma generate/install 会拉）
- 官方文档：docs.nestjs.com / prisma.io
- PostgreSQL：ftp.postgresql.org

### AI / LLM
- api.openai.com / platform.openai.com
- api.anthropic.com / console.anthropic.com
- huggingface.co / cdn-lfs.huggingface.co
- openrouter.ai / api.together.ai

### 部署 / 云控制台
- vercel.com / *.vercel.app
- netlify.com / *.netlify.app
- cloudflare.com / dash.cloudflare.com

### 其它常用
- google.com / googleapis.com / googleusercontent.com / storage.googleapis.com
- youtube.com / youtu.be
- x.com / twitter.com
- stackoverflow.com（一般直连，偶发被墙时走代理）
- wikipedia.org

## 不需要代理（建议加进 no_proxy / Gradle nonProxyHosts）

- 镜像加速：*.aliyun.com / *.aliyuncs.com / *.npmmirror.com / *.tuna.tsinghua.edu.cn
- 本项目部署：*.tencent.com / *.myqcloud.com（腾讯云 CVM）
- 本地与内网：localhost / 127.0.0.1 / ::1 / 10.* / 192.168.*

配套 shell 变量示例：

export no_proxy="localhost,127.0.0.1,::1,.aliyun.com,.aliyuncs.com,.npmmirror.com,.tencent.com,.myqcloud.com,.tuna.tsinghua.edu.cn"
export NO_PROXY="$no_proxy"

> 注：Gradle 走 `~/.gradle/gradle.properties` 的 `systemProp.http.nonProxyHosts` / `systemProp.https.nonProxyHosts`，格式用 `|` 分隔（如 `*.aliyun.com|*.npmmirror.com|localhost`）。
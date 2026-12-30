import path from 'node:path';
import type { NextConfig } from 'next';

const apiInternalUrl = process.env.API_INTERNAL_URL ?? 'http://localhost:3001';

const nextConfig: NextConfig = {
  output: 'standalone',
  // AI 周复盘是非流式请求。给上游模型的 120 秒超时留出收尾时间，避免代理先断开。
  experimental: { proxyTimeout: 125_000, proxyClientMaxBodySize: "101mb" },
  // standalone 产物以 monorepo 根为跟踪根，否则会漏掉 @maple/shared 与根 node_modules
  outputFileTracingRoot: path.join(process.cwd(), '../..'),
  async redirects() {
    // 资产中枢已从 /settings/assets 升为顶级 /assets：老书签与旧站内链接
    // 永久 308 到新地址（具体子页逐段保留，如 /settings/assets/memories → /assets/memories）
    return [
      {
        source: '/settings/assets',
        destination: '/assets',
        permanent: true,
      },
      {
        source: '/settings/assets/:path*',
        destination: '/assets/:path*',
        permanent: true,
      },
    ];
  },
  async rewrites() {
    // 注意：rewrites 在 next build 时固化。容器构建必须传入 API_INTERNAL_URL=http://api:3001，
    // 否则镜像内会代理到 localhost。浏览器始终请求同源 /api/*，避免 CORS 与跨站 Cookie。
    return [
      {
        source: '/api/:path*',
        destination: `${apiInternalUrl}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;

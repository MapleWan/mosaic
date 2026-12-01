import path from 'node:path';
import type { NextConfig } from 'next';

const apiInternalUrl = process.env.API_INTERNAL_URL ?? 'http://localhost:3001';

const nextConfig: NextConfig = {
  output: 'standalone',
  // standalone 产物以 monorepo 根为跟踪根，否则会漏掉 @maple/shared 与根 node_modules
  outputFileTracingRoot: path.join(process.cwd(), '../..'),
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

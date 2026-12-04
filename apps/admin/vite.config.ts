import { defineConfig, loadEnv } from 'vite';
import vue from '@vitejs/plugin-vue';
import { fileURLToPath } from 'node:url';

/**
 * 管理后台开发服务器：
 * - 端口与 API 代理目标都从仓库根 env 读取（pnpm env:dev 会把 .env.develop 同步成 .env），
 *   这样「管理平台接口」在 .env.develop / .env.example 里可见、可改，而不是写死在这里：
 *   ADMIN_DEV_PORT（默认 5173）= 后台 dev 访问地址；
 *   API_INTERNAL_URL（默认 http://localhost:3001）= /api 反代到的宿主机 NestJS。
 * - 生产部署不走这里：vite build 不使用 server.proxy，容器由 nginx 反代 /api → api:3001
 *   （见 docker-compose 的 admin 服务与 apps/admin/nginx.conf）。
 */
export default defineConfig(({ mode }) => {
  // 读仓库根目录的 .env（第三个参数 '' = 不加前缀过滤，取全部键）
  const env = loadEnv(mode, fileURLToPath(new URL('../../', import.meta.url)), '');

  return {
    plugins: [vue()],
    server: {
      port: Number(env.ADMIN_DEV_PORT ?? 5173),
      proxy: {
        '/api': {
          target: env.API_PROXY_TARGET ?? env.API_INTERNAL_URL ?? 'http://localhost:3001',
          // 保持 false：不改写 Host，让浏览器带来的 Origin(如 http://localhost:5173)
          // 与 API 收到的 Host 一致，从而通过全局 CSRF 守卫的同源判定
          // （改 true 会把 Host 重写成 localhost:3001，与 Origin 不等 → 变更请求一律 403）。
          changeOrigin: false,
        },
      },
    },
    build: {
      outDir: 'dist',
      sourcemap: false,
    },
  };
});

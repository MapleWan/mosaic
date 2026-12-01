import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, env } from 'prisma/config';

// Prisma CLI 不自动读取 .env，这里显式加载：
// - ../../.env：monorepo 根目录，pnpm dev / migrate 在宿主机执行时使用
// - .env：apps/api 本地覆盖（存在才加载，容器内则以环境变量为准）
for (const candidate of ['../../.env', '.env']) {
  const file = resolve(process.cwd(), candidate);
  if (existsSync(file)) {
    process.loadEnvFile(file);
  }
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: env('DATABASE_URL'),
  },
});

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { hash as hashPassword } from '@node-rs/argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';

// seed 由 Prisma CLI 以 `tsx prisma/seed.ts` 执行，cwd 为 apps/api
for (const candidate of ['../../.env', '.env']) {
  const file = resolve(process.cwd(), candidate);
  if (existsSync(file)) {
    process.loadEnvFile(file);
  }
}

const SITE_SETTING_ID = 'site';

async function main(): Promise<void> {
  const username = process.env.ADMIN_USERNAME;
  const password = process.env.ADMIN_PASSWORD;
  const databaseUrl = process.env.DATABASE_URL;

  if (!databaseUrl) {
    throw new Error('DATABASE_URL 未配置，请检查仓库根目录 .env');
  }
  if (!username || !password) {
    throw new Error('ADMIN_USERNAME / ADMIN_PASSWORD 未配置，请检查仓库根目录 .env');
  }

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: databaseUrl }),
  });

  try {
    // 默认算法即 Argon2id；显式给出成本参数，便于日后调优
    const passwordHash = await hashPassword(password, {
      memoryCost: 19_456,
      timeCost: 2,
      parallelism: 1,
    });

    // 管理员账号与站点用户完全分离；首个站点用户由管理员创建邀请链接注册
    const admin = await prisma.adminUser.upsert({
      where: { username },
      update: { passwordHash },
      create: { username, passwordHash },
      select: { id: true, username: true, createdAt: true },
    });

    const siteSetting = await prisma.siteSetting.upsert({
      where: { id: SITE_SETTING_ID },
      // 已存在时保持管理员在后台改过的内容，不覆盖
      update: {},
      create: {
        id: SITE_SETTING_ID,
        siteTitle: 'Mosaic',
        siteDescription: '记录你的工作，沉淀你的知识，让 AI 延续你的经验。',
        aboutMd: '',
        socialLinks: [],
      },
      select: { id: true, siteTitle: true },
    });

    console.log(`✔ 管理员账号就绪：${admin.username}（id=${admin.id}，仅用于 /admin 后台）`);
    console.log(`✔ 站点设置就绪：${siteSetting.id} / ${siteSetting.siteTitle}`);
    console.log('（密码仅以 argon2id 哈希入库，未打印）');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error('✘ seed 失败：', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});

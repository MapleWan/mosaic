import { Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { SkipThrottle, Throttle, ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  GLOBAL_THROTTLE_TTL_MS,
  LOGIN_THROTTLE,
  SHARE_UNLOCK_THROTTLE,
} from './throttle-policy.js';

/**
 * 限流守卫集成测试：用「探针控制器 + 真实 ThrottlerGuard」跑真实 HTTP 请求，
 * 不依赖数据库 / S3 / 任何外部服务，也不改 main.ts 的启动逻辑。
 *
 * 探针控制器的装饰器与真实路由一一对应：
 * - POST auth/login          → LOGIN_THROTTLE（按 username 计数）
 * - POST share/:token/unlock → SHARE_UNLOCK_THROTTLE（按 token 计数）
 * - GET  images/:id、health  → @SkipThrottle()（豁免全局）
 * - GET  search              → 无路由级覆盖（吃全局默认，按 IP 兜底）
 */

type ProbeRequest = {
  body?: unknown;
  params?: Record<string, string>;
  ip?: string;
};

@Controller()
class ThrottleProbeController {
  @Post('auth/login')
  @HttpCode(200)
  @Throttle(LOGIN_THROTTLE)
  login(@Req() req: ProbeRequest): { ok: true; ip?: string } {
    return { ok: true, ip: req.ip };
  }

  @Post('share/:token/unlock')
  @HttpCode(200)
  @Throttle(SHARE_UNLOCK_THROTTLE)
  unlock(): { unlocked: true } {
    return { unlocked: true };
  }

  @Get('images/:id')
  @SkipThrottle()
  image(): { ok: true } {
    return { ok: true };
  }

  @Get('health')
  @SkipThrottle()
  health(): { ok: true } {
    return { ok: true };
  }

  @Get('search')
  search(): { ok: true } {
    return { ok: true };
  }
}

type ProbeAppOptions = {
  /** 全局限额（次 / 60s），模拟 THROTTLE_GLOBAL_LIMIT */
  limit: number;
  /** 模拟 main.ts 里的 app.set('trust proxy', parseTrustProxy(TRUST_PROXY)) */
  trustProxy: boolean | number;
};

async function createProbeApp(options: ProbeAppOptions): Promise<NestExpressApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      ThrottlerModule.forRoot([
        { name: 'default', ttl: GLOBAL_THROTTLE_TTL_MS, limit: options.limit },
      ]),
    ],
    controllers: [ThrottleProbeController],
    providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
  }).compile();

  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  app.set('trust proxy', options.trustProxy);
  await app.init();
  return app;
}

/** 每次换一个「伪造客户端 IP」，模拟攻击者轮换 X-Forwarded-For */
let ipSeed = 0;
function forgedIp(): string {
  ipSeed += 1;
  return `198.18.${Math.floor(ipSeed / 250)}.${(ipSeed % 250) + 1}`;
}

const LOGIN_BODY = { username: 'maple', password: 'not-the-password' };

describe('登录限流（不信任代理）：伪造 X-Forwarded-For 无法分桶', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createProbeApp({ limit: 100, trustProxy: false });
  });
  afterAll(async () => {
    await app.close();
  });

  it('6 次不同随机 XFF 的登录尝试：前 5 次放行，第 6 次 429', async () => {
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await request(app.getHttpServer())
        .post('/auth/login')
        .set('X-Forwarded-For', forgedIp())
        .send(LOGIN_BODY)
        .expect(200);
    }

    const sixth = await request(app.getHttpServer())
      .post('/auth/login')
      .set('X-Forwarded-For', forgedIp())
      .send(LOGIN_BODY)
      .expect(429);
    expect(sixth.body).toMatchObject({ statusCode: 429 });
  });

  it('大小写 / 空白差异不产生新桶：同一账号连续 6 次，第 6 次 429', async () => {
    // 用独立账号，避开上一个用例已耗尽的 maple 桶
    const variants = ['caseTest', 'CaseTest', ' CASETEST ', 'casetest ', 'CaseTest'];
    for (const username of variants) {
      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ username, password: 'x' })
        .expect(200);
    }
    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ username: ' cAsEtEsT ', password: 'x' })
      .expect(429);
  });

  it('多账号互不挤占：bob 不受 maple 桶耗尽影响', async () => {
    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ username: 'bob', password: 'x' })
      .expect(200);
  });

  it('缺少 username 时退化为常量桶：第 6 次无 username 的登录同样 429', async () => {
    const app2 = await createProbeApp({ limit: 100, trustProxy: false });
    try {
      for (let attempt = 1; attempt <= 5; attempt += 1) {
        await request(app2.getHttpServer())
          .post('/auth/login')
          .send({ password: 'x' })
          .expect(200);
      }
      await request(app2.getHttpServer())
        .post('/auth/login')
        .send({ password: 'x' })
        .expect(429);
    } finally {
      await app2.close();
    }
  });
});

describe('登录限流（信任代理）：即使 XFF 被采信，也按 username 分桶', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createProbeApp({ limit: 100, trustProxy: 1 });
  });
  afterAll(async () => {
    await app.close();
  });

  it('req.ip 确实取自 XFF（前置代理覆盖 XFF 的前提成立），但登录桶不受其影响', async () => {
    const first = await request(app.getHttpServer())
      .post('/auth/login')
      .set('X-Forwarded-For', '203.0.113.7')
      .send(LOGIN_BODY)
      .expect(200);
    expect(first.body.ip).toBe('203.0.113.7');

    for (let attempt = 2; attempt <= 5; attempt += 1) {
      await request(app.getHttpServer())
        .post('/auth/login')
        .set('X-Forwarded-For', forgedIp())
        .send(LOGIN_BODY)
        .expect(200);
    }

    // 第 6 次即使换成没见过的新 IP，仍撞同一个 username 桶
    await request(app.getHttpServer())
      .post('/auth/login')
      .set('X-Forwarded-For', forgedIp())
      .send(LOGIN_BODY)
      .expect(429);
  });
});

describe('IP 兜底桶的行为：证明「只有上游覆盖 XFF 时才能信任代理」', () => {
  it('信任代理 + 上游覆盖 XFF：按真实 IP 分桶（limit=2）', async () => {
    const app = await createProbeApp({ limit: 2, trustProxy: 1 });
    try {
      await request(app.getHttpServer())
        .get('/search')
        .set('X-Forwarded-For', '203.0.113.7')
        .expect(200);
      await request(app.getHttpServer())
        .get('/search')
        .set('X-Forwarded-For', '203.0.113.7')
        .expect(200);
      await request(app.getHttpServer())
        .get('/search')
        .set('X-Forwarded-For', '203.0.113.7')
        .expect(429);

      // 另一个真实 IP 独立成桶
      await request(app.getHttpServer())
        .get('/search')
        .set('X-Forwarded-For', '198.51.100.9')
        .expect(200);
    } finally {
      await app.close();
    }
  });

  it('不信任代理 + 轮换伪造 XFF：所有请求仍落在同一个桶（limit=2，第 3 次 429）', async () => {
    const app = await createProbeApp({ limit: 2, trustProxy: false });
    try {
      await request(app.getHttpServer())
        .get('/search')
        .set('X-Forwarded-For', forgedIp())
        .expect(200);
      await request(app.getHttpServer())
        .get('/search')
        .set('X-Forwarded-For', forgedIp())
        .expect(200);
      await request(app.getHttpServer())
        .get('/search')
        .set('X-Forwarded-For', forgedIp())
        .expect(429);
    } finally {
      await app.close();
    }
  });
});

describe('高频只读豁免：全局限额被打满后图片与 /health 仍可用', () => {
  it('limit=2 时：5 次 GET /images/:id 与 5 次 GET /health 全部 200，随后 /search 第 3 次 429', async () => {
    const app = await createProbeApp({ limit: 2, trustProxy: false });
    try {
      for (let i = 0; i < 5; i += 1) {
        await request(app.getHttpServer())
          .get(`/images/img-${i}?variant=thumb`)
          .expect(200);
      }
      for (let i = 0; i < 5; i += 1) {
        await request(app.getHttpServer()).get('/health').expect(200);
      }

      // 豁免不改变「全局限额仍然生效」：普通只读接口照常计数
      await request(app.getHttpServer()).get('/search').expect(200);
      await request(app.getHttpServer()).get('/search').expect(200);
      await request(app.getHttpServer()).get('/search').expect(429);
    } finally {
      await app.close();
    }
  });
});

describe('分享解锁限流：按 token 计数，第 11 次 429', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createProbeApp({ limit: 100, trustProxy: false });
  });
  afterAll(async () => {
    await app.close();
  });

  it('同一 token 10 次放行，第 11 次 429（轮换伪造 XFF 也无效）', async () => {
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      await request(app.getHttpServer())
        .post('/share/token-a/unlock')
        .set('X-Forwarded-For', forgedIp())
        .send({ password: 'guess' })
        .expect(200);
    }
    await request(app.getHttpServer())
      .post('/share/token-a/unlock')
      .set('X-Forwarded-For', forgedIp())
      .send({ password: 'guess' })
      .expect(429);
  });

  it('另一个 token 独立成桶，不受前一个链接耗尽影响', async () => {
    await request(app.getHttpServer())
      .post('/share/token-b/unlock')
      .send({ password: 'guess' })
      .expect(200);
  });
});

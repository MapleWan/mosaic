import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { ViewerMiddleware } from './common/auth/viewer.middleware.js';
import type { CookieResponse, ViewerRequest } from './common/http/request-context.js';
import { parseTrustProxy } from './common/http/trust-proxy.js';
import { resolveGlobalThrottleLimit } from './common/throttle/throttle-policy.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get(ConfigService);
  const logger = new Logger('Bootstrap');

  // 代理信任（残余风险 F1）：Next rewrites（httpxy，未开 xfwd）只透传客户端自带的
  // X-Forwarded-For，不会追加真实 IP —— 信任它等于把限流键交给攻击者。
  // 因此默认不信任（TRUST_PROXY 为空 = false）；只有前置反向代理会「覆盖」XFF 时才设。
  const trustProxy = parseTrustProxy(config.get<string>('TRUST_PROXY'));
  app.set('trust proxy', trustProxy);

  // 默认 100KB 会误伤长文自动保存 / 导入 commit；显式抬到 12MB，
  // 超过上限由异常过滤器映射为 413 PAYLOAD_TOO_LARGE。
  app.useBodyParser('json', { limit: '12mb' });
  app.useBodyParser('urlencoded', { limit: '1mb', extended: true });

  // 统一前缀，默认 /api；浏览器侧经 Next rewrites 同源转发
  app.setGlobalPrefix(process.env.API_PREFIX ?? 'api');
  app.enableShutdownHooks();

  // 生产同源代理（Next 反代 /api），不开放跨域；仅本地开发允许 web dev server
  if (config.get<string>('NODE_ENV') !== 'production') {
    app.enableCors({
      origin: ['http://localhost:3000'],
      credentials: true,
    });
  }

  // 全局 Viewer 中间件：必须在路由注册前挂载，保证每个请求都有 req.viewer
  const viewerMiddleware = app.get(ViewerMiddleware);
  app.use((req: ViewerRequest, res: CookieResponse, next: (error?: unknown) => void) => {
    void viewerMiddleware.use(req, res, next);
  });

  const port = Number(config.get<string>('PORT') ?? 3001);
  const globalThrottleLimit = resolveGlobalThrottleLimit(
    config.get<string>('THROTTLE_GLOBAL_LIMIT'),
  );
  await app.listen(port);
  logger.log(`Mosaic API 已启动：http://localhost:${port}/api`);
  logger.log(
    trustProxy === false
      ? 'trust proxy 未启用：忽略 X-Forwarded-For（Next rewrites 不追加真实 IP，伪造 XFF 无效）'
      : `trust proxy 已启用：${String(trustProxy)}（仅当前置代理会覆盖 X-Forwarded-For 时才能用）`,
  );
  logger.log(
    `全局限流：${globalThrottleLimit} 次 / 分钟（THROTTLE_GLOBAL_LIMIT 可覆盖）；登录按 username、分享解锁按 token 计数，图片与 /health 豁免`,
  );
}

void bootstrap();

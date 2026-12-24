/**
 * 双通道认证守卫：PAT Bearer 与浏览器会话自动分流。
 *
 * - 请求带 `Authorization: Bearer msc_` 前缀 → 委托 PatGuard（token 即凭证，
 *   全局 CsrfGuard 对该前缀已豁免双提交）；
 * - 其余请求 → 委托 SessionGuard（cookie 会话，CSRF 照常校验）。
 * - 带 msc_ 前缀但校验失败的请求直接 401，绝不回退会话通道。
 *
 * 实现方式：PatGuard / SessionGuard 都是无模块绑定的纯类，直接组合实例——
 * PatGuard 的依赖 PrismaService 来自 @Global 的 PrismaModule，可安全注入。
 * 路由上 `@UseGuards(AnyAuthGuard)` 即可获得双通道访问，两个 guard 保持零改动。
 */

import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { PAT_PREFIX } from '@maple/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { PatGuard } from './pat.guard.js';
import { SessionGuard } from './session.guard.js';
import { readHeader, type ViewerRequest } from '../http/request-context.js';

@Injectable()
export class AnyAuthGuard implements CanActivate {
  private readonly pat: PatGuard;
  private readonly session = new SessionGuard();

  constructor(prisma: PrismaService) {
    this.pat = new PatGuard(prisma);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<ViewerRequest>();
    const authHeader = readHeader(req.headers, 'authorization');

    // PAT 通道：msc_ 前缀的 Bearer 请求必须通过 PAT 校验（无效即 401）
    if (authHeader?.startsWith(`Bearer ${PAT_PREFIX}`)) {
      return this.pat.canActivate(context);
    }

    // 会话通道：Viewer 中间件已挂载 req.viewer，此处只断言已登录
    return this.session.canActivate(context);
  }
}

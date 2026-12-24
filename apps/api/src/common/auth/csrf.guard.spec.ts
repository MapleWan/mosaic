import { describe, expect, it } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { PAT_PREFIX } from '@maple/shared';
import { CsrfGuard } from './csrf.guard.js';
import type { ViewerRequest } from '../http/request-context.js';

/** 构造一个只暴露 getRequest 的最小 ExecutionContext */
function mockContext(req: Partial<ViewerRequest>): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => req,
    }),
  } as unknown as ExecutionContext;
}

/** CsrfGuard 仅在 Origin 校验时用到 config，本组用例触达不到，给最小 stub */
function makeGuard(): CsrfGuard {
  const config = { get: () => undefined } as unknown as ConfigService;
  return new CsrfGuard(config);
}

describe('CsrfGuard — PAT Bearer 豁免', () => {
  it('合法 PAT 前缀的 Bearer POST 直接放行（无 CSRF cookie）', () => {
    const guard = makeGuard();
    const req: Partial<ViewerRequest> = {
      method: 'POST',
      url: '/api/assets/tokens/verify',
      headers: { authorization: `Bearer ${PAT_PREFIX}abcdef123` },
    };
    expect(guard.canActivate(mockContext(req))).toBe(true);
  });

  it('PAT 前缀大小写敏感：msc_ 之外不放行', () => {
    const guard = makeGuard();
    const req: Partial<ViewerRequest> = {
      method: 'POST',
      url: '/api/assets/anchors',
      headers: { authorization: 'Bearer not-a-pat-token' },
    };
    expect(() => guard.canActivate(mockContext(req))).toThrow(ForbiddenException);
  });

  it('无 Authorization 头的会话 POST 且无 CSRF cookie 时仍 403（不误伤会话防护）', () => {
    const guard = makeGuard();
    const req: Partial<ViewerRequest> = {
      method: 'POST',
      url: '/api/settings',
      headers: {},
    };
    expect(() => guard.canActivate(mockContext(req))).toThrow(ForbiddenException);
  });

  it('GET 请求始终放行（安全方法）', () => {
    const guard = makeGuard();
    const req: Partial<ViewerRequest> = {
      method: 'GET',
      url: '/api/assets/sync',
      headers: {},
    };
    expect(guard.canActivate(mockContext(req))).toBe(true);
  });
});

import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Viewer } from '@maple/shared';
import type { ViewerRequest } from '../http/request-context.js';
import { ANONYMOUS_VIEWER } from './viewer.js';

/** 注入当前访问者；匿名时返回 { authenticated: false, canEdit: false } */
export const CurrentViewer = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): Viewer => {
    const req = ctx.switchToHttp().getRequest<ViewerRequest>();
    return req.viewer ?? ANONYMOUS_VIEWER;
  },
);

/** 注入当前会话 id（改密时用于保留本会话、撤销其它会话） */
export const CurrentSessionId = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string | undefined => {
    const req = ctx.switchToHttp().getRequest<ViewerRequest>();
    return req.authSession?.id;
  },
);

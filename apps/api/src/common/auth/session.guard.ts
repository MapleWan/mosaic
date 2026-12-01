import {
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { ErrorCode } from '@maple/shared';
import type { ViewerRequest } from '../http/request-context.js';

/** 需要登录的路由守卫；匿名一律 401（可见性判定仍走 404，两者语义不同） */
@Injectable()
export class SessionGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<ViewerRequest>();
    if (req.viewer?.authenticated) {
      return true;
    }

    throw new UnauthorizedException({
      statusCode: 401,
      code: ErrorCode.UNAUTHORIZED,
      message: '请先登录',
    });
  }
}

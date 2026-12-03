import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  AcceptInviteInputSchema,
  ErrorCode,
  type AcceptInviteInput,
  type AcceptInviteResultDto,
  type InviteInfoDto,
} from '@maple/shared';
import { z } from 'zod';
import { CSRF_COOKIE } from '../../common/auth/auth.constants.js';
import { setCsrfCookie, setSessionCookie } from '../../common/auth/auth-cookies.js';
import { generateCsrfToken } from '../../common/auth/session-token.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import {
  parseCookies,
  readHeader,
  type CookieResponse,
  type ViewerRequest,
} from '../../common/http/request-context.js';
import { InvitationsService } from './invitations.service.js';

const InviteTokenSchema = z.string().min(16).max(256);

/**
 * 邀请注册（公开通道）：
 * - GET /invite/info?token=：注册页展示前预校验链接有效性
 * - POST /invite/:token/accept：设置用户名密码，成功即登录（写会话 Cookie）
 */
@Controller('invite')
export class InvitationsController {
  constructor(private readonly invitations: InvitationsService) {}

  @Get('info')
  info(@Query('token') token: string): Promise<InviteInfoDto> {
    const parsed = InviteTokenSchema.safeParse(token);
    if (!parsed.success) {
      return Promise.resolve({ valid: false });
    }
    return this.invitations.info(parsed.data);
  }

  @Post(':token/accept')
  @HttpCode(200)
  async accept(
    @Param('token') token: string,
    @Body(new ZodValidationPipe(AcceptInviteInputSchema)) input: AcceptInviteInput,
    @Req() req: ViewerRequest,
    @Res({ passthrough: true }) res: CookieResponse,
  ): Promise<AcceptInviteResultDto> {
    const parsed = InviteTokenSchema.safeParse(token);
    if (!parsed.success) {
      // token 形状不合法直接按无效链接处理，不进数据库查询
      throw new NotFoundException({
        statusCode: 404,
        code: ErrorCode.NOT_FOUND,
        message: '邀请链接无效',
      });
    }

    const { result, sessionToken } = await this.invitations.accept(parsed.data, input, {
      userAgent: readHeader(req.headers, 'user-agent'),
      ip: req.ip ?? req.socket.remoteAddress,
    });

    setSessionCookie(res, sessionToken);
    // 注册即登录：顺手下发 CSRF Cookie，前端后续写操作直接用
    const cookies = parseCookies(readHeader(req.headers, 'cookie'));
    if (!cookies[CSRF_COOKIE]) {
      setCsrfCookie(res, generateCsrfToken());
    }
    req.viewer = result.viewer;

    return result;
  }
}

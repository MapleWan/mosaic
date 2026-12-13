import {
  Catch,
  HttpException,
  HttpStatus,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import { ErrorCode, type ApiError, type ErrorCode as ErrorCodeType } from '@maple/shared';
import type { ViewerRequest } from '../http/request-context.js';

interface ResponseLike {
  status(code: number): { json(body: unknown): void };
}

const STATUS_TO_CODE: Record<number, ErrorCodeType> = {
  [HttpStatus.BAD_REQUEST]: ErrorCode.VALIDATION_ERROR,
  [HttpStatus.UNAUTHORIZED]: ErrorCode.UNAUTHORIZED,
  [HttpStatus.FORBIDDEN]: ErrorCode.FORBIDDEN,
  [HttpStatus.NOT_FOUND]: ErrorCode.NOT_FOUND,
  [HttpStatus.CONFLICT]: ErrorCode.CONFLICT,
  [HttpStatus.PAYLOAD_TOO_LARGE]: ErrorCode.PAYLOAD_TOO_LARGE,
  [HttpStatus.TOO_MANY_REQUESTS]: ErrorCode.RATE_LIMITED,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function normalizeMessage(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim().length > 0) {
    return value;
  }
  if (Array.isArray(value)) {
    const parts = value.filter((item): item is string => typeof item === 'string');
    if (parts.length > 0) {
      return parts.join('；');
    }
  }
  return undefined;
}

function prismaErrorCode(exception: unknown): string | undefined {
  if (isRecord(exception) && typeof exception.code === 'string' && exception.code.startsWith('P')) {
    return exception.code;
  }
  return undefined;
}

/**
 * 统一错误体：{ statusCode, code, message, details? }
 * - HttpException 按状态映射业务 code（含 413 → PAYLOAD_TOO_LARGE）
 * - Prisma P2002 → 409 CONFLICT，P2003 → 409 CONFLICT（外键限制），P2025 → 404 NOT_FOUND
 * - 未知异常 → 500 INTERNAL_ERROR，堆栈只写日志，绝不返回给客户端
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const response = http.getResponse<ResponseLike>();
    const request = http.getRequest<ViewerRequest>();

    let statusCode: number = HttpStatus.INTERNAL_SERVER_ERROR;
    let code: string = ErrorCode.INTERNAL_ERROR;
    let message = '服务器内部错误';
    let details: unknown;

    if (exception instanceof HttpException) {
      statusCode = exception.getStatus();
      // 先按状态码兜底映射，异常体里显式带了 code 再覆盖
      code = STATUS_TO_CODE[statusCode] ?? code;
      const body = exception.getResponse();

      if (typeof body === 'string') {
        message = body;
      } else if (isRecord(body)) {
        if (typeof body.code === 'string') {
          code = body.code;
        }
        message =
          normalizeMessage(body.message) ??
          normalizeMessage(body.error) ??
          (statusCode >= 500 ? '服务器内部错误' : message);
        details = body.details;
      }

      if (statusCode === HttpStatus.TOO_MANY_REQUESTS && code === ErrorCode.RATE_LIMITED) {
        // 只改写「没有业务 code」的通用限流；智能体的 429（AGENT_BUSY / AGENT_BUDGET_EXCEEDED）
        // 自带一句能行动的提示（等一下 / 明天重置），换成「请求过于频繁」会把信息吞掉
        message = '请求过于频繁，请稍后再试';
      }
      if (statusCode === HttpStatus.PAYLOAD_TOO_LARGE) {
        message = '请求体超过上限，请分批提交';
      }
      if (statusCode >= 500 && code === ErrorCode.INTERNAL_ERROR) {
        // 只有兜底错误才覆写文案；带显式业务 code 的 5xx（如 LLM_SECRET_UNAVAILABLE）
        // 保留服务端给出的可操作提示，不要被「服务器内部错误」吞掉
        message = '服务器内部错误';
      }
    } else {
      const prismaCode = prismaErrorCode(exception);
      if (prismaCode === 'P2002') {
        statusCode = HttpStatus.CONFLICT;
        code = ErrorCode.CONFLICT;
        message = '资源已存在，请检查唯一字段';
        details = isRecord(exception) ? exception.meta : undefined;
      } else if (prismaCode === 'P2003') {
        // 外键限制：例如空间下仍有文章时删空间，给出可读 409 而不是 500
        statusCode = HttpStatus.CONFLICT;
        code = ErrorCode.CONFLICT;
        message = '存在关联数据，无法完成操作';
      } else if (prismaCode === 'P2025') {
        statusCode = HttpStatus.NOT_FOUND;
        code = ErrorCode.NOT_FOUND;
        message = '资源不存在';
      } else {
        const stack = exception instanceof Error ? exception.stack : String(exception);
        this.logger.error(
          `未处理异常 ${request?.method ?? '?'} ${request?.url ?? '?'}`,
          stack,
        );
      }
    }

    const payload: ApiError = {
      statusCode,
      code: code as ErrorCodeType,
      message,
      ...(details === undefined ? {} : { details }),
    };

    response.status(statusCode).json(payload);
  }
}

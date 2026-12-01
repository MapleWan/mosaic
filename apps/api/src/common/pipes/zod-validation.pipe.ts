import { BadRequestException, Injectable, type PipeTransform } from '@nestjs/common';
import { ErrorCode } from '@maple/shared';
import { z, type ZodType } from 'zod';
import { markProvidedFields } from '../patch/provided-fields.js';

/**
 * zod 校验管道：
 *   @Body(new ZodValidationPipe(LoginInputSchema)) body: LoginInput
 * 失败抛 400 VALIDATION_ERROR，details 为 flatten 后的字段错误，前端可直接定位字段。
 *
 * 解析结果会带上请求体真实出现过的键集（不可枚举），
 * 服务层据此区分「未提供」与「显式清空」，避免 schema 默认值把未提供的字段回写进库。
 */
@Injectable()
export class ZodValidationPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodType<T>) {}

  transform(value: unknown): T {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: '请求参数校验失败',
        details: z.flattenError(result.error),
      });
    }

    return markProvidedFields(result.data, value);
  }
}

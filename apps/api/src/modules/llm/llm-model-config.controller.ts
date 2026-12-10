import { Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post, UseGuards } from '@nestjs/common';
import {
  CreateLlmModelConfigInputSchema,
  ErrorCode,
  LlmModelProbeInputSchema,
  LlmModelTestInputSchema,
  UpdateLlmModelConfigInputSchema,
  type CreateLlmModelConfigInput,
  type LlmModelConfigDto,
  type LlmModelConfigListDto,
  type LlmModelListDto,
  type LlmModelProbeInput,
  type LlmModelTestInput,
  type LlmModelTestResultDto,
  type UpdateLlmModelConfigInput,
  type Viewer,
} from '@maple/shared';
import { CurrentViewer } from '../../common/auth/current-viewer.decorator.js';
import { SessionGuard } from '../../common/auth/session.guard.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { LlmModelConfigService } from './llm-model-config.service.js';

/** Prisma cuid 形态：c + 小写字母数字 */
const CUID_PATTERN = /^c[a-z0-9]{20,32}$/;

/**
 * 用户级 LLM 模型配置：读写都锁定当前登录用户。
 *
 * - GET /llm-model-configs：自己的配置列表
 * - POST /llm-model-configs：新增一个或多个模型（共享同一份供应商 + 地址 + Key）
 * - POST /llm-model-configs/models：代理拉取供应商模型列表（不落库）
 * - POST /llm-model-configs/test：向上游发一次最小对话请求，验证模型可用性（不落库）
 * - PATCH /llm-model-configs/:id：只更新显式提供的字段，一次只改一条
 * - DELETE /llm-model-configs/:id：删除
 */
@Controller('llm-model-configs')
@UseGuards(SessionGuard)
export class LlmModelConfigController {
  constructor(private readonly configs: LlmModelConfigService) {}

  @Get()
  list(@CurrentViewer() viewer: Viewer): Promise<LlmModelConfigListDto> {
    return this.configs.list(viewer);
  }

  @Post()
  create(
    @Body(new ZodValidationPipe(CreateLlmModelConfigInputSchema)) input: CreateLlmModelConfigInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<LlmModelConfigListDto> {
    return this.configs.create(input, viewer);
  }

  @Post('models')
  probeModels(
    @Body(new ZodValidationPipe(LlmModelProbeInputSchema)) input: LlmModelProbeInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<LlmModelListDto> {
    return this.configs.probeModels(input, viewer);
  }

  @Post('test')
  testModel(
    @Body(new ZodValidationPipe(LlmModelTestInputSchema)) input: LlmModelTestInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<LlmModelTestResultDto> {
    return this.configs.testModel(input, viewer);
  }

  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateLlmModelConfigInputSchema)) input: UpdateLlmModelConfigInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<LlmModelConfigDto> {
    this.assertIdFormat(id);
    return this.configs.update(id, input, viewer);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @CurrentViewer() viewer: Viewer): Promise<void> {
    this.assertIdFormat(id);
    return this.configs.remove(id, viewer);
  }

  /** 格式非法与不存在回同一句 404，不做存在性探测 */
  private assertIdFormat(id: string): void {
    if (!CUID_PATTERN.test(id)) {
      throw new NotFoundException({
        statusCode: 404,
        code: ErrorCode.NOT_FOUND,
        message: '模型配置不存在',
      });
    }
  }
}
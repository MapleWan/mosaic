import {
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  CreateEmbeddingModelConfigInputSchema,
  EmbeddingModelProbeInputSchema,
  EmbeddingModelTestInputSchema,
  ErrorCode,
  UpdateEmbeddingModelConfigInputSchema,
  type CreateEmbeddingModelConfigInput,
  type EmbeddingModelConfigDto,
  type EmbeddingModelConfigListDto,
  type EmbeddingModelListDto,
  type EmbeddingModelProbeInput,
  type EmbeddingModelTestInput,
  type EmbeddingModelTestResultDto,
  type UpdateEmbeddingModelConfigInput,
  type Viewer,
} from '@maple/shared';
import { CurrentViewer } from '../../common/auth/current-viewer.decorator.js';
import { SessionGuard } from '../../common/auth/session.guard.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { EmbeddingModelConfigService } from './embedding-model-config.service.js';

/** Prisma cuid 形态：c + 小写字母数字 */
const CUID_PATTERN = /^c[a-z0-9]{20,32}$/;

/**
 * 用户级 embedding 模型配置：读写都锁定当前登录用户。
 *
 * - GET /embedding-model-configs：自己的配置列表
 * - POST /embedding-model-configs：新增一个或多个模型（共享同一份供应商 + 地址 + Key）
 * - POST /embedding-model-configs/models：代理拉取供应商模型列表（不落库）
 * - POST /embedding-model-configs/test：向上游发一次最小向量化请求，验证模型可用性（不落库）
 * - PATCH /embedding-model-configs/:id：只更新显式提供的字段，一次只改一条
 * - DELETE /embedding-model-configs/:id：删除
 */
@Controller('embedding-model-configs')
@UseGuards(SessionGuard)
export class EmbeddingModelConfigController {
  constructor(private readonly configs: EmbeddingModelConfigService) {}

  @Get()
  list(@CurrentViewer() viewer: Viewer): Promise<EmbeddingModelConfigListDto> {
    return this.configs.list(viewer);
  }

  @Post()
  create(
    @Body(new ZodValidationPipe(CreateEmbeddingModelConfigInputSchema))
    input: CreateEmbeddingModelConfigInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<EmbeddingModelConfigListDto> {
    return this.configs.create(input, viewer);
  }

  @Post('models')
  probeModels(
    @Body(new ZodValidationPipe(EmbeddingModelProbeInputSchema)) input: EmbeddingModelProbeInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<EmbeddingModelListDto> {
    return this.configs.probeModels(input, viewer);
  }

  @Post('test')
  testModel(
    @Body(new ZodValidationPipe(EmbeddingModelTestInputSchema)) input: EmbeddingModelTestInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<EmbeddingModelTestResultDto> {
    return this.configs.testModel(input, viewer);
  }

  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateEmbeddingModelConfigInputSchema))
    input: UpdateEmbeddingModelConfigInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<EmbeddingModelConfigDto> {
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

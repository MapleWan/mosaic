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
  CreateImageGenModelConfigInputSchema,
  ErrorCode,
  ImageGenModelTestInputSchema,
  UpdateImageGenModelConfigInputSchema,
  type CreateImageGenModelConfigInput,
  type ImageGenModelConfigDto,
  type ImageGenModelConfigListDto,
  type ImageGenModelTestInput,
  type ImageGenModelTestResultDto,
  type UpdateImageGenModelConfigInput,
  type Viewer,
} from '@maple/shared';
import { CurrentViewer } from '../../common/auth/current-viewer.decorator.js';
import { SessionGuard } from '../../common/auth/session.guard.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { ImageGenModelConfigService } from './image-gen-model-config.service.js';

/** Prisma cuid 形态：c + 小写字母数字 */
const CUID_PATTERN = /^c[a-z0-9]{20,32}$/;

/**
 * 用户级文生图模型配置：读写都锁定当前登录用户。
 *
 * - GET /image-gen-model-configs：自己的配置列表
 * - POST /image-gen-model-configs：新增一个或多个模型（共享同一份供应商 + 地址 + Key）
 * - POST /image-gen-model-configs/test：向上游真实生成一张图，验证模型可用性（不落库，消耗一次生图额度）
 * - PATCH /image-gen-model-configs/:id：只更新显式提供的字段，一次只改一条
 * - DELETE /image-gen-model-configs/:id：删除
 *
 * 刻意没有 /models 代理拉取端点：MiniMax 原生端点不提供模型列表，
 * 候选清单由 shared 的 IMAGE_GEN_MODEL_CANDIDATES 维护，新模型手填。
 */
@Controller('image-gen-model-configs')
@UseGuards(SessionGuard)
export class ImageGenModelConfigController {
  constructor(private readonly configs: ImageGenModelConfigService) {}

  @Get()
  list(@CurrentViewer() viewer: Viewer): Promise<ImageGenModelConfigListDto> {
    return this.configs.list(viewer);
  }

  @Post()
  create(
    @Body(new ZodValidationPipe(CreateImageGenModelConfigInputSchema))
    input: CreateImageGenModelConfigInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<ImageGenModelConfigListDto> {
    return this.configs.create(input, viewer);
  }

  @Post('test')
  testModel(
    @Body(new ZodValidationPipe(ImageGenModelTestInputSchema)) input: ImageGenModelTestInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<ImageGenModelTestResultDto> {
    return this.configs.testModel(input, viewer);
  }

  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateImageGenModelConfigInputSchema))
    input: UpdateImageGenModelConfigInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<ImageGenModelConfigDto> {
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
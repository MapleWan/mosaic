import { Module } from '@nestjs/common';
import { EmbeddingModelConfigController } from './embedding-model-config.controller.js';
import { EmbeddingModelConfigService } from './embedding-model-config.service.js';
import { LlmModelConfigController } from './llm-model-config.controller.js';
import { LlmModelConfigService } from './llm-model-config.service.js';

/**
 * 用户级 AI 模型配置：对话模型（LLM）与向量模型（embedding）同属一个凭据域，
 * 共用同一套加密密钥、SSRF 策略与限流口径，因此放在同一个模块里。
 */
@Module({
  controllers: [LlmModelConfigController, EmbeddingModelConfigController],
  providers: [LlmModelConfigService, EmbeddingModelConfigService],
  exports: [LlmModelConfigService, EmbeddingModelConfigService],
})
export class LlmModule {}

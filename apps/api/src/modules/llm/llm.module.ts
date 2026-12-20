import { Module } from '@nestjs/common';
import { ChatModelFactory } from './chat-model.factory.js';
import { EmbeddingClientService } from './embedding-client.service.js';
import { EmbeddingModelConfigController } from './embedding-model-config.controller.js';
import { EmbeddingModelConfigService } from './embedding-model-config.service.js';
import { LlmModelConfigController } from './llm-model-config.controller.js';
import { LlmModelConfigService } from './llm-model-config.service.js';

/**
 * 用户级 AI 模型配置：对话模型（LLM）与向量模型（embedding）同属一个凭据域，
 * 共用同一套加密密钥、SSRF 策略与限流口径，因此放在同一个模块里。
 *
 * ChatModelFactory 是唯一把对话密文解成明文并交给 SDK 的地方，EmbeddingClientService
 * 是向量侧的同一角色：下游模块（knowledge）只拿向量结果，不需要、也不应该自己去碰 apiKeyCipher。
 */
@Module({
  controllers: [LlmModelConfigController, EmbeddingModelConfigController],
  providers: [LlmModelConfigService, EmbeddingModelConfigService, ChatModelFactory, EmbeddingClientService],
  exports: [LlmModelConfigService, EmbeddingModelConfigService, ChatModelFactory, EmbeddingClientService],
})
export class LlmModule {}

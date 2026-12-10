import { Module } from '@nestjs/common';
import { LlmModelConfigController } from './llm-model-config.controller.js';
import { LlmModelConfigService } from './llm-model-config.service.js';

@Module({
  controllers: [LlmModelConfigController],
  providers: [LlmModelConfigService],
  exports: [LlmModelConfigService],
})
export class LlmModule {}
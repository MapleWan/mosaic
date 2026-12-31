import { Module } from '@nestjs/common';
import { PersonalKnowledgeController } from './personal-knowledge.controller.js';
import { PersonalKnowledgeService } from './personal-knowledge.service.js';

@Module({
  controllers: [PersonalKnowledgeController],
  providers: [PersonalKnowledgeService],
})
export class PersonalKnowledgeModule {}

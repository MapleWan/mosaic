import { Module } from '@nestjs/common';
import { KnowledgeModule } from '../knowledge/knowledge.module.js';
import { JournalController } from './journal.controller.js';
import { JournalService } from './journal.service.js';

@Module({
  imports: [KnowledgeModule],
  controllers: [JournalController],
  providers: [JournalService],
  // agents 模块的只读工具要复用同一套归属收窄逻辑，不能再开一条数据访问路径
  exports: [JournalService],
})
export class JournalModule {}

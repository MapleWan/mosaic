import { Module } from '@nestjs/common';
import { KnowledgeModule } from '../knowledge/knowledge.module.js';
import { NotesController } from './notes.controller.js';
import { NotesService } from './notes.service.js';

@Module({
  imports: [KnowledgeModule],
  controllers: [NotesController],
  providers: [NotesService],
  // 后续 journal-keeper 智能体要复用同一套归属收窄逻辑读写便笺，不能再开一条数据访问路径
  exports: [NotesService],
})
export class NotesModule {}

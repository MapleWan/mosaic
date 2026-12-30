import { Module } from '@nestjs/common';
import { KnowledgeModule } from '../knowledge/knowledge.module.js';
import { SearchModule } from '../search/search.module.js';
import { ImportController } from './import.controller.js';
import { ImportService } from './import.service.js';

/**
 * 导入模块：复用 SearchModule 暴露的 SearchIndexService 做提交后的索引刷新，
 * 同时通过 KnowledgeModule 把新导入的文章排入知识块索引队列。
 */
@Module({
  imports: [SearchModule, KnowledgeModule],
  controllers: [ImportController],
  providers: [ImportService],
  exports: [ImportService],
})
export class ImportModule {}

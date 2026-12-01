import { Module } from '@nestjs/common';
import { SearchController } from './search.controller.js';
import { SearchIndexService } from './search-index.service.js';
import { SearchService } from './search.service.js';

/**
 * 搜索模块：
 * - SearchIndexService：search_vector 写入侧（P3 起被 posts / 导入复用）
 * - SearchService / SearchController：GET /search 只读查询（P4）
 */
@Module({
  controllers: [SearchController],
  providers: [SearchIndexService, SearchService],
  exports: [SearchIndexService],
})
export class SearchModule {}

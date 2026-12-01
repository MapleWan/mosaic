import { Module } from '@nestjs/common';
import { SearchModule } from '../search/search.module.js';
import { ImportController } from './import.controller.js';
import { ImportService } from './import.service.js';

/**
 * 导入模块：复用 SearchModule 暴露的 SearchIndexService 做提交后的索引刷新。
 */
@Module({
  imports: [SearchModule],
  controllers: [ImportController],
  providers: [ImportService],
})
export class ImportModule {}

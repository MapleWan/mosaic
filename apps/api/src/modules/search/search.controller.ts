import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import type { SearchResult, Viewer } from '@maple/shared';
import { CurrentViewer } from '../../common/auth/current-viewer.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { SearchService } from './search.service.js';

/**
 * 搜索查询串：q 去空白后 1-100 字符，否则 400。
 * 本地 schema 比 shared 的 SearchQuerySchema（max 200）更严，但不改共享契约，
 * 避免影响已在用旧上限的调用方。
 */
const SearchQueryInputSchema = z.object({
  q: z.string().trim().min(1).max(100),
  spaceSlug: z.string().trim().min(1).max(120).optional(),
});
type SearchQueryInput = z.infer<typeof SearchQueryInputSchema>;

@Controller('search')
export class SearchController {
  constructor(private readonly search: SearchService) {}

  /** 公开搜索：匿名只命中 published + public + 公开空间；站长可搜全部 */
  @Get()
  find(
    @Query(new ZodValidationPipe(SearchQueryInputSchema)) query: SearchQueryInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<SearchResult> {
    return this.search.search(query.q, query.spaceSlug, viewer);
  }
}

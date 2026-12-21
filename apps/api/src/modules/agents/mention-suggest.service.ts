import { Injectable } from '@nestjs/common';
import type { MentionSuggestDto, Viewer } from '@maple/shared';
import { JournalService } from '../journal/journal.service.js';
import { PostsService } from '../posts/posts.service.js';

/** 每组候选的条数：弹层是给键盘秒选的，不是搜索页 */
const GROUP_LIMIT = 8;

/**
 * @ 引用的候选源（GET /api/agents/mention-suggest）。
 *
 * 只做「组装定位标识」这一件事：文章复用 posts 的 agent 检索 / 列表（空关键词时
 * 列最近更新），日志走 JournalService.suggestDays 的 DB 检索（时间线首页内存过滤
 * 在日志攒多后搜不到旧天），待办只取今天的。全部走既有服务的 viewer
 * 归属收窄，这里不新开任何写路径。
 */
@Injectable()
export class MentionSuggestService {
  constructor(
    private readonly posts: PostsService,
    private readonly journal: JournalService,
  ) {}

  async suggest(viewer: Viewer, q: string): Promise<MentionSuggestDto> {
    const keyword = q.trim();

    const [postList, journals, today] = await Promise.all([
      keyword
        ? this.posts.searchForAgent(viewer, { q: keyword, limit: GROUP_LIMIT })
        : this.posts.listForAgent(viewer, { limit: GROUP_LIMIT }),
      this.journal.suggestDays(viewer, keyword, GROUP_LIMIT),
      this.journal.getToday(viewer),
    ]);

    const needle = keyword.toLowerCase();
    const todos = (today.entry?.todos ?? [])
      .filter((todo) => !needle || todo.text.toLowerCase().includes(needle))
      .slice(0, GROUP_LIMIT)
      .map((todo) => ({
        id: todo.id,
        day: today.today,
        text: todo.text,
        done: todo.done,
      }));

    return {
      posts: postList.items.slice(0, GROUP_LIMIT).map((item) => ({
        spaceSlug: item.spaceSlug,
        slug: item.slug,
        title: item.title,
        updatedAt: item.updatedAt,
      })),
      journals,
      todos,
    };
  }
}

import { describe, expect, it } from 'vitest';
import { ASSISTANT_DEFINITION } from './assistant.agent.js';
import { JOURNAL_KEEPER_DEFINITION } from '../journal-keeper/journal-keeper.agent.js';
import { KNOWLEDGE_SEEKER_DEFINITION } from '../knowledge-seeker/knowledge-seeker.agent.js';

/**
 * 主智能体与两个子智能体（每日记录管家 / 知识馆员）的职责边界。
 *
 * 这条边界一旦模糊，后果不是「多给了个工具」，而是路由摇摆：
 * supervisor 的候选描述里两个智能体都能答同一类问题，模型随机挑一个，
 * 用户看到的标题在各智能体之间来回跳。
 */
describe('主智能体的工具边界', () => {
  it('只挂 journal.getToday，其余只读工具归管家与知识馆员', () => {
    expect(ASSISTANT_DEFINITION.toolKeys).toEqual(['journal.getToday']);
  });

  it('拿不到任何写工具，因此不可能产生待确认提案', () => {
    const writeKeys = ['journal.addTodos', 'journal.saveEntry', 'journal.updateTodo', 'journal.deleteTodo', 'journal.checkin', 'journal.applyTodoTemplate'];
    for (const key of writeKeys) {
      expect(ASSISTANT_DEFINITION.toolKeys).not.toContain(key);
    }
  });

  it('与管家只共享 getToday 一个工具', () => {
    const shared = ASSISTANT_DEFINITION.toolKeys.filter((key) =>
      JOURNAL_KEEPER_DEFINITION.toolKeys.includes(key),
    );
    expect(shared).toEqual(['journal.getToday']);
  });

  it('管家持有全套记录工具，覆盖主智能体放弃的那部分', () => {
    expect(JOURNAL_KEEPER_DEFINITION.toolKeys).toEqual(
      expect.arrayContaining([
        'journal.getDay',
        'journal.getTimeline',
        'journal.listTodoTemplates',
        'posts.listActivity',
        'posts.search',
        'posts.read',
        'notes.listActivity',
      ]),
    );
  });

  it('搜文章、读正文、读便笺动态、知识检索只能由子智能体做，主智能体都拿不到', () => {
    // 主智能体一旦持有 posts.search / posts.read，它就会绕过路由自己去读文章，
    // 同时让 supervisor 的「读记录归管家、查知识归馆员」这两条边界重新变糊
    expect(ASSISTANT_DEFINITION.toolKeys).not.toContain('posts.read');
    expect(ASSISTANT_DEFINITION.toolKeys).not.toContain('posts.search');
    expect(ASSISTANT_DEFINITION.toolKeys).not.toContain('notes.listActivity');
    expect(ASSISTANT_DEFINITION.toolKeys).not.toContain('knowledge.search');
  });

  it('知识检索的纯检索问题归馆员：馆员持有入口与深读工具，且没有任何写工具', () => {
    expect(KNOWLEDGE_SEEKER_DEFINITION.toolKeys).toEqual(
      expect.arrayContaining(['knowledge.search', 'posts.search', 'posts.read']),
    );
    const writeKeys = ['journal.addTodos', 'journal.saveEntry', 'journal.updateTodo', 'journal.deleteTodo', 'journal.checkin', 'journal.applyTodoTemplate'];
    for (const key of writeKeys) {
      expect(KNOWLEDGE_SEEKER_DEFINITION.toolKeys).not.toContain(key);
    }
    expect(KNOWLEDGE_SEEKER_DEFINITION.sideEffects).toBe('read');
  });
});

import { describe, expect, it } from 'vitest';
import { buildSupervisorSystemPrompt } from './supervisor.prompt.js';

/**
 * 路由 prompt 的回归保护。
 *
 * 这段规则是被真实事故逼出来的：用户说「帮我新建一下待办」，
 * 旧 prompt 写着「倾向于 direct：问题很轻就选 direct」，
 * 路由模型把这句话判成轻量请求 → direct → 主智能体没有写工具 →
 * 用户只得到一句「我目前只能读取记录，写入和删除暂时不支持」。
 *
 * prompt 里的每一条软性措辞都是一次潜在的误路由，这里把它们钉住。
 */
describe('supervisor 路由 prompt', () => {
  const prompt = buildSupervisorSystemPrompt();

  it('写请求必须交给子智能体，不能选 direct', () => {
    expect(prompt).toContain('必须交给提供该能力的子智能体');
    expect(prompt).toContain('绝不能选 direct');
  });

  it('不再按「问题轻不轻」判断该不该 direct', () => {
    expect(prompt).not.toContain('倾向于 direct');
    expect(prompt).not.toContain('问题很轻');
  });

  it('候选里列得出已注册的子智能体', () => {
    expect(prompt).toContain('当前候选：direct、journal-keeper');
  });

  it('能力清单带上子智能体的描述与全部工具', () => {
    expect(prompt).toContain('子智能体 journal-keeper');
    expect(prompt).toContain('journal.addTodos');
    expect(prompt).toContain('journal.saveEntry');
  });
});

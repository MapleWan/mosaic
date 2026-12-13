import { describe, expect, it } from 'vitest';
import { extractRoutePayload } from './route.js';

/**
 * 路由参数的宽松解析。
 *
 * 这组用例来自真实事故：MiniMax（OpenAI 兼容端点）把路由工具的 arguments
 * 写成 `"journal-keeper"` 而不是 `{"next":"journal-keeper"}`，
 * LangChain 的 withStructuredOutput 在 schema 校验处抛错，
 * 于是每一次写请求都被静默降级成 direct —— 子智能体永远不会被调用。
 *
 * 解析必须对参数形态宽容，但 next 的合法性仍由调用方按白名单判定。
 */
const ALLOWED = ['direct', 'journal-keeper'];

describe('extractRoutePayload', () => {
  it('标准对象形态', () => {
    const message = {
      tool_calls: [{ id: 'c1', name: 'select_agent', args: { next: 'journal-keeper', reason: '写待办' } }],
    };
    expect(extractRoutePayload(message, ALLOWED)).toEqual({
      next: 'journal-keeper',
      reason: '写待办',
    });
  });

  it('JSON 字符串形态：一个 JSON 字符串值', () => {
    const message = {
      tool_calls: [{ id: 'c1', name: 'select_agent', args: '"journal-keeper"' }],
    };
    expect(extractRoutePayload(message, ALLOWED)?.next).toBe('journal-keeper');
  });

  it('裸值形态：既不是 JSON 也不是对象', () => {
    const message = {
      tool_calls: [{ id: 'c1', name: 'select_agent', args: 'journal-keeper' }],
    };
    expect(extractRoutePayload(message, ALLOWED)?.next).toBe('journal-keeper');
  });

  it('带引号的裸值', () => {
    const message = {
      tool_calls: [{ id: 'c1', name: 'select_agent', args: '"journal-keeper"' }],
    };
    expect(extractRoutePayload(message, ALLOWED)?.next).toBe('journal-keeper');
  });

  it('端点用 arguments 字段而不是 args', () => {
    const message = {
      tool_calls: [{ id: 'c1', name: 'select_agent', arguments: '{"next":"journal-keeper"}' }],
    };
    expect(extractRoutePayload(message, ALLOWED)?.next).toBe('journal-keeper');
  });

  it('模型不调工具时，从正文里匹配候选名', () => {
    const message = { content: '这个问题应该交给 journal-keeper 处理。' };
    expect(extractRoutePayload(message, ALLOWED)?.next).toBe('journal-keeper');
  });

  it('正文兜底时长的候选名优先', () => {
    const message = { content: 'direct 之外还有 journal-keeper' };
    expect(extractRoutePayload(message, ALLOWED)?.next).toBe('journal-keeper');
  });

  it('什么都没有时返回 null，交给调用方降级', () => {
    expect(extractRoutePayload({ content: '今天天气不错' }, ALLOWED)).toBeNull();
    expect(extractRoutePayload({}, ALLOWED)).toBeNull();
  });

  it('参数为空对象时退回正文匹配', () => {
    const message = {
      content: 'journal-keeper',
      tool_calls: [{ id: 'c1', name: 'select_agent', args: {} }],
    };
    expect(extractRoutePayload(message, ALLOWED)?.next).toBe('journal-keeper');
  });
});

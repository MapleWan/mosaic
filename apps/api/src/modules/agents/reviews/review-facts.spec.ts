import { BadGatewayException, BadRequestException } from '@nestjs/common';
import { ReviewReportSchema } from '@maple/shared';
import { describe, expect, it } from 'vitest';
import { analysisTask } from './review-analysis.js';
import { buildFacts, localReport, reviewPeriod } from './review-facts.js';

const now = new Date('2027-01-01T05:00:00Z');
const period = reviewPeriod(undefined, now);
const empty = { entries: [], notes: [], posts: [], noteCount: 0, postCount: 0, previousActions: [] };
const todo = { text: '写文档', done: false };
const monday = {
  day: new Date('2026-12-28'), contentMd: '完成第一个版本', checkedIn: true,
  todos: [todo, todo, { text: '开发', done: true }],
};
const materials = {
  ...empty,
  entries: [monday, { ...monday, day: new Date('2026-12-30'), contentMd: '  ', todos: [todo] }],
  notes: [{ id: 'abc', content: '尝试结对', updatedAt: new Date('2026-12-29T17:00:00Z') }],
  noteCount: 1,
};

describe('每周复盘', () => {
  it('上海时区按周一到周日取数，跨年只统计到今天', () => {
    expect(period.weekStart).toBe('2026-12-28');
    expect(period.through).toBe('2027-01-01');
    expect(period.activity.gte.toISOString()).toBe('2026-12-27T16:00:00.000Z');
    expect(period.activity.lt.toISOString()).toBe('2027-01-01T16:00:00.000Z');
    expect(reviewPeriod('2026-12-27', now).weekStart).toBe('2026-12-21');
    expect(reviewPeriod('2026-12-22', now).through).toBe('2026-12-27');
    expect(() => reviewPeriod('2026-02-30', now)).toThrow(BadRequestException);
    expect(() => reviewPeriod('2027-01-04', now)).toThrow(BadRequestException);
  });

  it('没有实质记录不生成报告或建议，只有打卡时也不杜撰结论', () => {
    const entry = { ...monday, contentMd: ' ', todos: [], checkedIn: false };
    expect(localReport(buildFacts(period, { ...empty, entries: [entry] }))).toBeNull();
    const facts = buildFacts(period, { ...empty, entries: [{ ...entry, checkedIn: true }] });
    expect(localReport(facts)?.insights).toEqual([]);
  });

  it('统计全部待办，按日去重同名记录，引用带可回查的来源', () => {
    const facts = buildFacts(period, materials);
    expect(facts.days).toHaveLength(7);
    expect(facts.stats).toEqual({ total: 4, done: 1, checkins: 2, logs: 1, notes: 1, posts: 0 });
    expect(facts.sources.at(-1)).toMatchObject({ href: '/journal/notes#note-abc', day: '2026-12-30' });
    const report = ReviewReportSchema.parse(localReport(facts));
    expect(report.insights[0].sources.map((s) => s.day)).toEqual(['2026-12-28', '2026-12-30']);
    expect(report.insights[1].sources[0].href).toBe('/journal?day=2026-12-28');
    expect(buildFacts(period, { ...materials, entries: [monday] }).version).not.toBe(facts.version);
  });

  it('提示词只带摘要和引用编号，不发送内部链接，模型不能指定来源地址', () => {
    const task = analysisTask(buildFacts(period, materials));
    expect(task.input).not.toContain('/journal');
    const raw = {
      summary: '完成了第一个版本',
      insights: [{ title: '先做小版本', detail: '验证了第一步', refs: [1, 1], href: 'https://example.org' }],
      suggestions: ['写十分钟文档', '写十分钟文档'],
    };
    const report = task.parse('```json\n' + JSON.stringify(raw) + '\n```');
    expect(report.insights[0].sources).toEqual([{
      day: '2026-12-28', kind: 'log', href: '/journal?day=2026-12-28', excerpt: monday.contentMd,
    }]);
    expect(report.suggestions).toEqual(['写十分钟文档']);
    raw.insights[0].refs = [1000];
    expect(() => task.parse(JSON.stringify(raw))).toThrow(BadGatewayException);
    expect(() => task.parse('没有 JSON')).toThrow(BadGatewayException);
  });
});

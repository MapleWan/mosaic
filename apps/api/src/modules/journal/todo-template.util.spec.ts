import { describe, expect, it } from 'vitest';

import { normalizeTemplateItems, planTemplateTodos, readTemplateItems } from './todo-template.util';

describe('readTemplateItems', () => {
  it('非数组一律返回空数组', () => {
    expect(readTemplateItems(null)).toEqual([]);
    expect(readTemplateItems('["a"]')).toEqual([]);
    expect(readTemplateItems({ text: 'a' })).toEqual([]);
  });

  it('兼容旧的纯字符串数组（早期 items 是 string[]）', () => {
    expect(readTemplateItems([' 晨会 ', '', '写周报'])).toEqual([
      { text: '晨会', startTime: null, endTime: null },
      { text: '写周报', startTime: null, endTime: null },
    ]);
  });

  it('对象数组保留时间段', () => {
    expect(
      readTemplateItems([
        { text: '晨会', startTime: '09:00', endTime: '10:00' },
        { text: '写周报' },
      ]),
    ).toEqual([
      { text: '晨会', startTime: '09:00', endTime: '10:00' },
      { text: '写周报', startTime: null, endTime: null },
    ]);
  });

  it('格式不对的时间被丢弃为 null，脏条目直接扔掉', () => {
    expect(
      readTemplateItems([
        { text: '晨会', startTime: '9:00', endTime: '25:00' },
        { text: '   ' },
        42,
        null,
        { startTime: '09:00' },
      ]),
    ).toEqual([{ text: '晨会', startTime: null, endTime: null }]);
  });
});

describe('normalizeTemplateItems', () => {
  it('去首尾空格并丢掉空文本', () => {
    expect(
      normalizeTemplateItems([
        { text: '  晨会  ' },
        { text: '   ' },
        { text: '写周报' },
      ]),
    ).toEqual([
      { text: '晨会', startTime: null, endTime: null },
      { text: '写周报', startTime: null, endTime: null },
    ]);
  });

  it('文本与时间段都相同才去重，同名不同时间是两条不同安排', () => {
    expect(
      normalizeTemplateItems([
        { text: '晨会', startTime: '09:00', endTime: '10:00' },
        { text: '晨会', startTime: '09:00', endTime: '10:00' },
        { text: '晨会', startTime: '14:00', endTime: '15:00' },
        { text: '晨会' },
      ]),
    ).toEqual([
      { text: '晨会', startTime: '09:00', endTime: '10:00' },
      { text: '晨会', startTime: '14:00', endTime: '15:00' },
      { text: '晨会', startTime: null, endTime: null },
    ]);
  });

  it('模板条目不携带完成状态（即使入参里混入了 done 也会被剔除）', () => {
    const withDone = [{ text: '晨会', done: true }] as unknown as Parameters<
      typeof normalizeTemplateItems
    >[0];
    expect(normalizeTemplateItems(withDone)).toEqual([
      { text: '晨会', startTime: null, endTime: null },
    ]);
  });
});

describe('planTemplateTodos', () => {
  it('当天没有待办时全部新增', () => {
    const plan = planTemplateTodos([{ text: '晨会' }, { text: '写周报' }], []);
    expect(plan).toEqual({
      toCreate: [
        { text: '晨会', startTime: null, endTime: null },
        { text: '写周报', startTime: null, endTime: null },
      ],
      skipped: 0,
    });
  });

  it('文本与时间段都相同且未完成的待办被跳过', () => {
    const plan = planTemplateTodos(
      [{ text: '晨会', startTime: '09:00', endTime: '10:00' }],
      [{ text: ' 晨会 ', done: false, startTime: '09:00', endTime: '10:00' }],
    );
    expect(plan).toEqual({ toCreate: [], skipped: 1 });
  });

  it('同名但时间段不同不算重复（并行安排都要保留）', () => {
    const plan = planTemplateTodos(
      [
        { text: '晨会', startTime: '09:00', endTime: '10:00' },
        { text: '晨会', startTime: '09:00', endTime: '10:30' },
      ],
      [{ text: '晨会', done: false, startTime: '09:00', endTime: '10:00' }],
    );
    expect(plan).toEqual({
      toCreate: [{ text: '晨会', startTime: '09:00', endTime: '10:30' }],
      skipped: 1,
    });
  });

  it('同名已完成的不算重复，会再补一条', () => {
    const plan = planTemplateTodos([{ text: '晨会' }], [{ text: '晨会', done: true }]);
    expect(plan).toEqual({ toCreate: [{ text: '晨会', startTime: null, endTime: null }], skipped: 0 });
  });

  it('模板内部的重复条目在规范化阶段合并，不计入 skipped', () => {
    const plan = planTemplateTodos([{ text: '晨会' }, { text: ' 晨会 ' }], []);
    expect(plan).toEqual({ toCreate: [{ text: '晨会', startTime: null, endTime: null }], skipped: 0 });
  });

  it('时间段重叠的两条待办互不影响，都会被新建', () => {
    const plan = planTemplateTodos(
      [
        { text: '需求评审', startTime: '09:00', endTime: '10:30' },
        { text: '修复线上问题', startTime: '09:30', endTime: '10:00' },
      ],
      [{ text: '晨会', done: false, startTime: '09:00', endTime: '09:15' }],
    );
    expect(plan.skipped).toBe(0);
    expect(plan.toCreate.map((item) => item.text)).toEqual(['需求评审', '修复线上问题']);
  });

  it('批量新建条目上的 done 会随计划透传（建即完成）', () => {
    const plan = planTemplateTodos([{ text: '写周报', done: true }, { text: '晨会' }], []);
    expect(plan).toEqual({
      toCreate: [
        { text: '写周报', startTime: null, endTime: null, done: true },
        { text: '晨会', startTime: null, endTime: null },
      ],
      skipped: 0,
    });
  });
});

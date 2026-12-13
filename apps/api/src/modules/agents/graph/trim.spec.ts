import { AIMessage, HumanMessage } from '@langchain/core/messages';
import { describe, expect, it } from 'vitest';
import { HISTORY_IMAGE_LIMIT, limitHistoryImages, trimMessages } from './trim.js';

/** 压缩后的真实量级：长边 1280 的照片 base64 仍在几十上百 KB */
const BIG_DATA_URL = `data:image/webp;base64,${'A'.repeat(120_000)}`;

function humanWithImage(text: string, images = 1): HumanMessage {
  return new HumanMessage({
    content: [
      { type: 'text', text },
      ...Array.from({ length: images }, () => ({ type: 'image_url', image_url: { url: BIG_DATA_URL } })),
    ],
  });
}

function imageCount(message: HumanMessage): number {
  if (!Array.isArray(message.content)) {
    return 0;
  }
  return message.content.filter((part) => typeof part !== 'string' && part.type === 'image_url').length;
}

describe('trimMessages：图片按固定成本计预算', () => {
  it('带图的历史不会因 data URL 体积被整条挤出窗口（第二轮「忘图」回归）', () => {
    const withImage = humanWithImage('这张图里是什么？');
    const answer = new AIMessage({ content: '玫红背景上有一个白色实心圆。' });
    const followUp = new HumanMessage({ content: '那它是什么风格？' });
    const trimmed = trimMessages([withImage, answer, followUp], 24_000);
    expect(trimmed).toHaveLength(3);
    expect(imageCount(trimmed[0] as HumanMessage)).toBe(1);
  });

  it('文本超预算时仍然从安全边界裁剪，图片的固定成本也参与预算', () => {
    const old = humanWithImage('旧问题', 2);
    const oldAnswer = new AIMessage({ content: '旧回答'.repeat(100) });
    const recent = new HumanMessage({ content: '新问题' });
    // 预算只够最新一条：2 张图 2_400 + 文本远超 500，旧消息整组被裁掉
    const trimmed = trimMessages([old, oldAnswer, recent], 500);
    expect(trimmed).toHaveLength(1);
    expect(trimmed[0]).toBe(recent);
  });

  it('预算充足时原样返回，不动消息实例', () => {
    const messages = [new HumanMessage({ content: '你好' }), new AIMessage({ content: '你好！' })];
    expect(trimMessages(messages, 24_000)).toBe(messages);
  });
});

describe('limitHistoryImages：保最新几张，更早的降级成文字占位', () => {
  it('超过上限的旧图被替换成占位文字，最新的保留', () => {
    const older = humanWithImage('第一轮的图', 2);
    const newer = humanWithImage('第二轮的图', 2);
    const limited = limitHistoryImages([older, newer], HISTORY_IMAGE_LIMIT);
    // 最新 3 张保留：newer 的 2 张 + older 的第 2 张；older 的第 1 张变占位
    expect(imageCount(limited[1] as HumanMessage)).toBe(2);
    expect(imageCount(limited[0] as HumanMessage)).toBe(1);
    const oldContent = (limited[0] as HumanMessage).content as Array<{ type: string; text?: string }>;
    expect(oldContent.some((part) => part.type === 'text' && part.text?.includes('已省略'))).toBe(true);
  });

  it('不修改原消息：state 里的历史不能被裁剪逻辑悄悄改写', () => {
    const message = humanWithImage('图', 2);
    limitHistoryImages([message], 0);
    expect(imageCount(message)).toBe(2);
  });

  it('传 0 即全部去图：路由模型不必为像素花视觉 token', () => {
    const limited = limitHistoryImages([humanWithImage('图', 3)], 0);
    expect(imageCount(limited[0] as HumanMessage)).toBe(0);
  });

  it('纯文本历史原样通过', () => {
    const messages = [new HumanMessage({ content: '你好' }), new AIMessage({ content: '你好！' })];
    const limited = limitHistoryImages(messages, 3);
    expect(limited[0]).toBe(messages[0]);
    expect(limited[1]).toBe(messages[1]);
  });
});
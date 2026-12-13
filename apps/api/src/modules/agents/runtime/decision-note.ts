import { previewText } from './preview.js';

/**
 * 提案定论后回喂给模型的「决策简报」。
 *
 * 用户批准 / 拒绝之后，写操作的结果只躺在提案行里 —— 模型不知道发生了什么，
 * 下一条消息它还会以为自己停在「等确认」。settle 端点把这些结果压成一条注入消息，
 * 让模型接着生成一句面向用户的总结，代替原先前端派生的「已执行」提示条。
 *
 * 措辞上有两条红线：
 * 1. 标明这是系统注入而不是用户原话，否则模型会把简报当成新指令再跑一轮工具；
 * 2. 明说「不要再产生提案」—— 被拒绝的条目对用户来说已经是结论，重提只会惹恼用户。
 */
export type DecisionNoteItem = {
  toolKey: string;
  summary: string;
  status: 'applied' | 'failed' | 'rejected';
  errorMessage?: string | null;
  appliedResult?: unknown;
};

/** 执行结果给模型的截断：够看出「写了什么 / 跳过几条」，不必把整篇正文塞回上下文 */
const RESULT_PREVIEW_CHARS = 300;

export function buildDecisionNote(items: DecisionNoteItem[]): string {
  const lines = items.map((item, index) => {
    const head = `${index + 1}. ${item.toolKey}`;
    if (item.status === 'applied') {
      const result = previewText(item.appliedResult, RESULT_PREVIEW_CHARS);
      return `${head}（已执行）：${item.summary}${result ? ` → 执行结果：${result}` : ''}`;
    }
    if (item.status === 'failed') {
      return `${head}（执行失败）：${item.summary} → 原因：${item.errorMessage ?? '工具返回了错误，未写入任何内容'}`;
    }
    return `${head}（用户已拒绝）：${item.summary}，未做任何修改${item.errorMessage ? `（用户备注：${item.errorMessage}）` : ''}`;
  });

  return [
    '【系统注入，非用户原话】用户对上一轮的写操作提案已做出处理，结果如下：',
    ...lines,
    '请直接用一两句话向用户确认以上结果（被拒绝或失败的条目说明未做任何修改即可）。',
    '不要把这些当成新的写操作请求，也不要重复产生提案。',
  ].join('\n');
}

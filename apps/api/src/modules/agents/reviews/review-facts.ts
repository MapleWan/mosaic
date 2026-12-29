import { createHash } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import type { ReviewAction, ReviewReport, ReviewSource, WeeklyReviewDto } from '@maple/shared';
import { addDays, dayKey, parseDay, todayInZone } from '../../journal/day.util.js';

export function reviewPeriod(day?: string, now = new Date()) {
  const today = todayInZone(now);
  const selected = day ?? today;
  const date = parseDay(selected);
  if (!date || selected < '1000-01-08') throw new BadRequestException('复盘日期不合法');
  const weekStart = addDays(selected, -((date.getUTCDay() + 6) % 7));
  if (weekStart > today) throw new BadRequestException('还不能复盘未来的一周');
  const end = addDays(weekStart, 6);
  const through = end < today ? end : today;
  return {
    today, weekStart, through,
    // 日志按 DATE 存储，便笺与文章按真实时间戳存储。当前周只统计到今天。
    days: { gte: parseDay(weekStart)!, lte: parseDay(through)! },
    activity: {
      gte: new Date(weekStart + 'T00:00:00+08:00'),
      lt: new Date(addDays(through, 1) + 'T00:00:00+08:00'),
    },
  };
}

export type Period = ReturnType<typeof reviewPeriod>;
type DayEntry = {
  day: Date;
  contentMd: string;
  checkedIn: boolean;
  todos: { text: string; done: boolean }[];
};
type Materials = {
  entries: DayEntry[];
  notes: { id: string; content: string; updatedAt: Date }[];
  posts: { slug: string; title: string; space: { slug: string }; updatedAt: Date }[];
  noteCount: number;
  postCount: number;
  previousActions: ReviewAction[];
};

function excerpt(text: string, limit: number) {
  const plain = text.replace(/\s+/g, ' ').trim();
  return plain.length > limit ? plain.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, '') + '…' : plain;
}

export function buildFacts(period: Period, input: Materials) {
  const byDay = new Map(input.entries.map((entry) => [dayKey(entry.day), entry]));
  const sources: ReviewSource[] = [];
  const open = new Map<string, ReviewSource[]>();
  const days = Array.from({ length: 7 }, (_, i) => {
    const day = addDays(period.weekStart, i);
    const entry = byDay.get(day);
    const todos = entry?.todos ?? [];
    const done = todos.filter((item) => item.done).length;
    const hasLog = Boolean(entry?.contentMd.trim());
    const checkedIn = Boolean(entry?.checkedIn);
    const href = '/journal?day=' + day;
    if (entry && hasLog) {
      sources.push({ day, kind: 'log', href, excerpt: excerpt(entry.contentMd, 600) });
    }
    if (todos.length) {
      const sample = todos.slice(0, 10).map((item) =>
        (item.done ? '✓ ' : '○ ') + excerpt(item.text, 50));
      sources.push({
        day, kind: 'todos', href,
        excerpt: '完成 ' + done + '/' + todos.length + ' · ' + sample.join('、') + (todos.length > 10 ? '…' : ''),
      });
      for (const todo of todos) {
        const text = todo.text.trim();
        if (todo.done || !text) continue;
        const occurrences = open.get(text) ?? [];
        // 同一天的同名任务只计一次，不能据此推断用户拖延。
        if (occurrences.at(-1)?.day !== day) {
          occurrences.push({ day, kind: 'todos', href, excerpt: '未完成 · ' + text });
        }
        open.set(text, occurrences);
      }
    }
    if (checkedIn) sources.push({ day, kind: 'checkin', href, excerpt: '当天已打卡' });
    return { day, checkedIn, hasLog, done, total: todos.length };
  });

  for (const note of input.notes) {
    sources.push({
      day: todayInZone(note.updatedAt), kind: 'note', excerpt: excerpt(note.content, 180),
      href: '/journal/notes#note-' + encodeURIComponent(note.id),
    });
  }
  for (const post of input.posts) {
    sources.push({
      day: todayInZone(post.updatedAt), kind: 'post', excerpt: excerpt(post.title, 100),
      href: '/' + encodeURIComponent(post.space.slug) + '/posts/' + encodeURIComponent(post.slug),
    });
  }

  const stats: WeeklyReviewDto['stats'] = {
    done: days.reduce((sum, d) => sum + d.done, 0),
    total: days.reduce((sum, d) => sum + d.total, 0),
    logs: days.filter((d) => d.hasLog).length,
    checkins: days.filter((d) => d.checkedIn).length,
    notes: input.noteCount,
    posts: input.postCount,
  };
  const followUp = input.previousActions.map(({ day, todo }) => ({
    day, text: todo?.text, status: todo ? (todo.done ? '已完成' : '未完成') : '已移除',
  }));
  const version = createHash('sha256')
    .update(JSON.stringify({ stats, sources, followUp })).digest('hex');
  return { period, days, stats, sources, followUp, open, version };
}

export type Facts = ReturnType<typeof buildFacts>;

/** 尚未调用模型时，提供可核对的观察和可采纳的小步骤，不猜测原因。 */
export function localReport({ stats, days, sources, open, followUp }: Facts): ReviewReport | null {
  if (!sources.length) return null;
  const insights: ReviewReport['insights'] = [];
  const suggestions: string[] = [];
  const mostFrequent = [...open.entries()].sort((a, b) => b[1].length - a[1].length)[0];
  if (mostFrequent) {
    const [text, refs] = mostFrequent;
    const label = excerpt(text, 48);
    insights.push({
      title: refs.length > 1 ? '多个日期都有同名待办' : '留给下一步的事',
      detail: refs.length > 1
        ? `「${label}」在 ${refs.length} 天的清单中还未勾选。它是需要重复做的事，还是同一件事一直没有推进？`
        : `「${label}」还没有勾选。它是否仍然值得投入时间？`,
      sources: refs.slice(-3),
    });
    suggestions.push(followUp.some((action) => action.text === text)
      ? '选一个还没有推进的任务，决定继续、拆小或取消'
      : `花 10 分钟确定「${label}」的下一步`);
  }
  const peak = [...days].sort((a, b) => b.done - a.done)[0];
  if (peak.done > 0) {
    const source = sources.find((s) => s.kind === 'todos' && s.day === peak.day)!;
    insights.push({
      title: '回看有进展的一天',
      detail: `${peak.day.slice(5).replace('-', '/')} 完成了 ${peak.done} 项待办。当天有什么安排值得再试一次？`,
      sources: [source],
    });
    suggestions.push('从完成的任务中选一件，写下一个下次还能用的方法');
  } else if (stats.logs || stats.notes || stats.posts) {
    const latest = sources.filter((s) => ['log', 'note', 'post'].includes(s.kind))
      .sort((a, b) => b.day.localeCompare(a.day))[0];
    insights.push({
      title: '从一条记录开始',
      detail: '重读最近留下的这条记录，哪一个想法值得继续？',
      sources: [latest],
    });
    suggestions.push('回看上周的记录，挑一个想法写下第一步');
  }
  if (!suggestions.length) suggestions.push('打卡时记下一件今天做得不错的事');
  const parts = [
    stats.total && `清单上的 ${stats.total} 项待办已完成 ${stats.done} 项`,
    stats.logs && `写了 ${stats.logs} 天日志`,
    stats.checkins && `打卡 ${stats.checkins} 天`,
    stats.notes && `有 ${stats.notes} 张便笺更新`,
    stats.posts && `有 ${stats.posts} 篇文章更新`,
  ];
  return { summary: '这一周，' + parts.filter(Boolean).join('，') + '。', insights, suggestions };
}

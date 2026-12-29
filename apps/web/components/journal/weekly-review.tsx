"use client";

import type { ReviewReport, WeeklyReviewDto } from "@maple/shared";
import { ArrowUpRightIcon, BookOpenIcon, ChevronDownIcon, LoaderCircleIcon, SparklesIcon, Trash2Icon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { toErrorMessage } from "@/lib/api/client";
import { adoptReviewAction, deleteReview, generateReview, updateTodo } from "@/lib/api/journal";
import { formatDateTime } from "@/lib/format";
import { formatDayShort, shiftDay } from "./journal-day";
import { Remember } from "./growth-editor";
import { ReviewActions } from "./review-actions";
import { ReviewOverview } from "./review-overview";

const SOURCE_NAMES = { log: "日志", todos: "待办", note: "便笺", post: "文章", checkin: "打卡" };

function Insights({ report, weekStart }: { report: ReviewReport; weekStart: string }) {
  return (
    <div className="space-y-5">
      <p className="text-[0.95rem] leading-7 whitespace-pre-line wrap-anywhere">{report.summary}</p>
      {report.insights.map(({ title, detail, sources }, index) => (
        <section key={index} className="border-t pt-5">
          <h3 className="flex gap-3 font-medium wrap-anywhere">
            <span className="pt-0.5 font-mono text-sm text-primary">0{index + 1}</span>{title}
          </h3>
          <p className="mt-2 text-sm leading-7 wrap-anywhere text-muted-foreground">{detail}</p>
          <details className="group mt-2">
            <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-xs font-medium text-primary hover:underline [&::-webkit-details-marker]:hidden">
              查看依据 · {sources.length} 条
              <ChevronDownIcon className="size-3 transition-transform group-open:rotate-180" />
            </summary>
            <div className="mt-2 space-y-2">
              {sources.map((source, i) => (
                <Link href={source.href} key={i} className="block rounded-lg bg-muted/70 p-3 text-xs hover:bg-accent">
                  <span className="flex items-center gap-1 text-primary">
                    {formatDayShort(source.day)} · {SOURCE_NAMES[source.kind]} <ArrowUpRightIcon className="size-3" />
                  </span>
                  <span className="mt-1.5 block leading-relaxed wrap-anywhere">{source.excerpt}</span>
                </Link>
              ))}
            </div>
          </details>
          <Remember title={title} body={detail} source="week" weeks={[weekStart]} />
        </section>
      ))}
    </div>
  );
}

function ReviewDialog({ remove, saved, busy, confirm }: {
  remove?: boolean;
  saved: boolean;
  busy: boolean;
  confirm: () => void;
}) {
  const action = remove ? "删除 AI 复盘" : saved ? "重新生成" : "生成 AI 复盘";
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        {remove ? (
          <Button disabled={busy} variant="ghost" size="icon-sm" aria-label={action} title={action}><Trash2Icon /></Button>
        ) : (
          <Button disabled={busy} size="sm" variant={saved ? "outline" : "default"}><SparklesIcon />{action}</Button>
        )}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{action}？</AlertDialogTitle>
          <AlertDialogDescription>
            {remove ? "删除这周保存的 AI 总结和引用摘录，恢复到基础回顾。原始记录和已采纳的待办都会保留。" :
              "将本周统计、日志与待办摘录、便笺摘录、文章标题、上周回访情况及已授权的成长记忆和目标发送给你设置的默认对话模型。"}
            {!remove && (saved ? "生成成功后替换旧报告，已采纳的待办不变。" : "报告和引用摘录会保存到你的私人复盘中。")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>取消</AlertDialogCancel>
          <AlertDialogAction variant={remove ? "destructive" : "default"} onClick={confirm}>{action}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function WeeklyReview({ initial }: { initial: WeeklyReviewDto }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [operation, setOperation] = useState<string | null>(null);
  const [error, setError] = useState("");
  const busy = pending || !!operation;
  const { report, ai, changed, generatedAt, weekStart, stats } = initial;
  const hasRecords = stats.logs + stats.checkins + stats.total + stats.notes + stats.posts > 0;
  const saved = !!generatedAt;

  async function run(name: string, request: () => Promise<unknown>, success: string) {
    if (busy) return;
    setOperation(name);
    setError("");
    try {
      await request();
      startTransition(() => router.refresh());
      toast.success(success);
    } catch (err) {
      setError(toErrorMessage(err, "操作未完成，请稍后再试"));
    } finally {
      setOperation(null);
    }
  }

  return (
    <div className="space-y-5">
      <ReviewOverview review={initial} />
      {error && <p role="alert" className="rounded-xl bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
      <div className="grid items-start gap-4 md:grid-cols-[minmax(0,1.65fr)_minmax(17rem,1fr)]">
        <article className="glass-panel min-w-0 p-5 sm:p-6" aria-busy={busy}>
          <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 font-serif text-lg font-semibold">
              {saved ? <SparklesIcon className="size-4 text-primary" /> : <BookOpenIcon className="size-4 text-primary" />}
              {saved ? "AI 周复盘" : "一周回顾"}
            </h2>
            <div className="flex items-center gap-1">
              {operation === "generate" ? (
                <span role="status" className="flex items-center gap-2 text-sm text-primary">
                  <LoaderCircleIcon className="size-4 animate-spin" />正在梳理这一周…
                </span>
              ) : ai === "ready" && hasRecords ? (
                <ReviewDialog saved={saved} busy={busy}
                  confirm={() => run("generate", () => generateReview(weekStart), "AI 周复盘已保存")} />
              ) : null}
              {saved && <ReviewDialog remove saved busy={busy}
                confirm={() => run("remove", () => deleteReview(weekStart), "已删除本周 AI 复盘")} />}
            </div>
          </header>
          {generatedAt && (
            <p className="mb-4 text-xs leading-relaxed text-muted-foreground">
              生成于 {formatDateTime(generatedAt)}
              {changed && <span className="mt-1 block text-primary">原始记录已变化。上方统计已更新，这份报告和摘录保留生成时的内容。</span>}
            </p>
          )}
          {report ? <Insights key={generatedAt} report={report} weekStart={weekStart} /> : (
            <div className="py-5">
              <h3 className="font-medium">这周还没有记录</h3>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">留下一篇日志、一条待办或一张便笺，就可以开始复盘。</p>
              <div className="mt-5 flex flex-wrap gap-2">
                <Button asChild><Link href="/journal/log">写今日日志</Link></Button>
                <Button asChild variant="outline"><Link href={`/journal/review?day=${shiftDay(weekStart, -7)}`}>回看上一周</Link></Button>
              </div>
            </div>
          )}
          {report && !saved && (
            <footer className="mt-5 border-t pt-4 text-xs leading-relaxed text-muted-foreground">
              {ai === "disabled" ? "基础回顾由记录统计生成，站点暂未开启 AI 功能。" :
                ai === "unconfigured" ? <>当前为基础回顾。<Link href="/settings/ai" className="text-primary hover:underline">设置默认对话模型</Link> 后可生成 AI 复盘。</> :
                  "当前为基础回顾。只有确认生成 AI 复盘后，才会将素材发送给默认对话模型。"}
            </footer>
          )}
        </article>
        <ReviewActions review={initial} busy={busy}
          adopt={(suggestion, day) => run("adopt", () => adoptReviewAction({ weekStart, suggestion, day }), "已采纳，可在待办中查看")}
          toggle={(todo) => run("toggle", () => updateTodo(todo.id, { done: !todo.done }), todo.done ? "已恢复待办" : "已完成待办")} />
      </div>
    </div>
  );
}

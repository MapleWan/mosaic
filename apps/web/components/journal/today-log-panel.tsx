"use client";

import * as React from "react";
import {
  CalendarCheckIcon,
  CheckIcon,
  Loader2Icon,
  NotebookPenIcon,
  SparklesIcon,
} from "lucide-react";
import { toast } from "sonner";
import { useRouter } from "next/navigation";

import { TemplateManager } from "@/components/journal/template-manager";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toErrorMessage } from "@/lib/api/client";
import { applyTemplate, saveDay, toggleCheckin } from "@/lib/api/journal";
import {
  MAX_JOURNAL_CONTENT_LENGTH,
  type DailyEntryDto,
  type DailyTemplateDto,
  type JournalTodayDto,
} from "@maple/shared";

import { formatDayLabel, weekdayLabel } from "./journal-day";

type TodayLogPanelProps = {
  initial: JournalTodayDto;
  templates: DailyTemplateDto[];
};

type SaveState = "idle" | "saving" | "saved" | "error";

/** 自动保存的静默期：停止输入这么久才落库，避免每敲一个字都发请求 */
const AUTOSAVE_DELAY_MS = 1000;

/**
 * 下拉框里的「清空选择」项用的哨兵值。
 *
 * Radix Select 不允许 Item 的 value 为空字符串，所以用一个不与真实 id 撞车的哨兵；
 * 选中它时把受控值回写成空字符串，选中项就回到占位文案。
 */
const CLEAR_SELECTION = "__clear__";

/**
 * 工作日志页：今天的日志正文 + 打卡 + 日志模板。
 *
 * - 「今天」由服务端按 Asia/Shanghai 给出（initial.today），客户端不自算时区；
 * - 正文是轻量 textarea，停止输入 1s 后自动 PUT 落库，卸载 / 打卡 / 套用模板前先冲刷；
 * - 打卡返回 entry，连续天数等统计由总览页重新取数，这里只更新打卡状态；
 * - 套用模板会覆盖当天正文，已写内容时先弹确认；
 * - 写操作成功后 router.refresh()，让服务端数据保持一致；
 */
export function TodayLogPanel({ initial, templates }: TodayLogPanelProps) {
  const id = React.useId();
  const router = useRouter();
  const day = initial.today;

  const [entry, setEntry] = React.useState<DailyEntryDto | null>(initial.entry);
  const [templateItems, setTemplateItems] = React.useState<DailyTemplateDto[]>(templates);
  const [content, setContent] = React.useState(initial.entry?.contentMd ?? "");
  const [saveState, setSaveState] = React.useState<SaveState>("idle");
  const [checkingIn, setCheckingIn] = React.useState(false);
  const [selectedTemplateId, setSelectedTemplateId] = React.useState("");
  const [pendingTemplate, setPendingTemplate] = React.useState<DailyTemplateDto | null>(null);
  const [applying, setApplying] = React.useState(false);
  const [managerOpen, setManagerOpen] = React.useState(false);

  // 异步回调与卸载清理都要读最新的「已落库内容 / 当前输入」
  const savedRef = React.useRef(initial.entry?.contentMd ?? "");
  const contentRef = React.useRef(content);
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const syncTimeline = React.useCallback(() => {
    router.refresh();
  }, [router]);

  const flush = React.useCallback(
    async (value: string) => {
      if (value === savedRef.current) return;
      setSaveState("saving");
      try {
        const saved = await saveDay(day, { contentMd: value });
        savedRef.current = saved.contentMd;
        setEntry((prev) =>
          prev
            ? {
                ...prev,
                contentMd: saved.contentMd,
                updatedAt: saved.updatedAt,
                templateId: saved.templateId ?? prev.templateId,
              }
            : saved,
        );
        // 落库期间又改了内容：保持「保存中」，等下一次冲刷
        setSaveState(contentRef.current === saved.contentMd ? "saved" : "saving");
        syncTimeline();
      } catch (error) {
        setSaveState("error");
        toast.error(toErrorMessage(error));
      }
    },
    [day, syncTimeline],
  );

  const cancelTimer = React.useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  // 卸载时把还没落库的输入冲刷掉（离开页面不丢字）
  React.useEffect(
    () => () => {
      cancelTimer();
      if (contentRef.current !== savedRef.current) void flush(contentRef.current);
    },
    [cancelTimer, flush],
  );

  function handleContentChange(value: string) {
    setContent(value);
    contentRef.current = value;
    cancelTimer();

    if (value === savedRef.current) {
      setSaveState("idle");
      return;
    }

    setSaveState("saving");
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      void flush(value);
    }, AUTOSAVE_DELAY_MS);
  }

  async function handleCheckin() {
    if (checkingIn) return;
    setCheckingIn(true);
    try {
      cancelTimer();
      await flush(contentRef.current);

      const result = await toggleCheckin(day, { checkedIn: !entry?.checkedIn });
      setEntry((prev) => ({
        ...(prev ?? result.entry),
        checkedIn: result.entry.checkedIn,
        updatedAt: result.entry.updatedAt,
      }));
      syncTimeline();
      toast.success(result.entry.checkedIn ? "今日已打卡" : "已取消今日打卡");
    } catch (error) {
      toast.error(toErrorMessage(error));
    } finally {
      setCheckingIn(false);
    }
  }

  async function runApply(template: DailyTemplateDto) {
    setApplying(true);
    try {
      cancelTimer();
      const next = await applyTemplate({ day, templateId: template.id });
      savedRef.current = next.contentMd;
      contentRef.current = next.contentMd;
      setContent(next.contentMd);
      setEntry((prev) =>
        prev
          ? {
              ...prev,
              contentMd: next.contentMd,
              templateId: next.templateId,
              updatedAt: next.updatedAt,
            }
          : next,
      );
      setSaveState("saved");
      syncTimeline();
      toast.success(`已套用模板「${template.name}」`);
    } catch (error) {
      toast.error(toErrorMessage(error));
    } finally {
      setApplying(false);
    }
  }

  function requestApply(templateId: string) {
    const template = templateItems.find((item) => item.id === templateId);
    if (!template || applying) return;

    // 已有内容且与模板不同：覆盖不可逆，先确认
    if (content.trim() && content !== template.contentMd) {
      setPendingTemplate(template);
      return;
    }
    void runApply(template);
  }

  const saveLabel =
    saveState === "saving"
      ? "保存中…"
      : saveState === "saved"
        ? "已自动保存"
        : saveState === "error"
          ? "保存失败，请再试一次"
          : "停止输入后自动保存";

  return (
    <section aria-labelledby={`${id}-today-heading`} className="space-y-4">
      <div className="glass-panel p-5 sm:p-6">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="font-mono text-[0.65rem] tracking-[0.24em] text-muted-foreground uppercase">
              Today
            </p>
            <h2
              id={`${id}-today-heading`}
              className="mt-1 font-serif text-xl font-semibold tracking-tight"
            >
              {formatDayLabel(day)}
              <span className="ml-2 text-sm font-normal text-muted-foreground">
                {weekdayLabel(day)}
              </span>
            </h2>
          </div>

          <Button
            type="button"
            variant={entry?.checkedIn ? "secondary" : "default"}
            className="rounded-full"
            disabled={checkingIn}
            onClick={() => void handleCheckin()}
          >
            {checkingIn ? (
              <Loader2Icon className="animate-spin" aria-hidden />
            ) : entry?.checkedIn ? (
              <CheckIcon aria-hidden />
            ) : (
              <CalendarCheckIcon aria-hidden />
            )}
            {entry?.checkedIn ? "今日已打卡" : "打卡"}
          </Button>
        </header>

        {/* 模板操作放在正文上方：选模板 / 套用 / 管理都在正文之前，写作时不用往下找 */}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Label htmlFor={`${id}-template`} className="sr-only">
            选择要套用的模板
          </Label>
          <Select
            value={selectedTemplateId}
            onValueChange={(next) =>
              setSelectedTemplateId(next === CLEAR_SELECTION ? "" : next)
            }
          >
            <SelectTrigger id={`${id}-template`} className="w-full sm:w-56">
              <SelectValue placeholder="套用模板…" />
            </SelectTrigger>
            <SelectContent>
              {templateItems.map((template) => (
                <SelectItem key={template.id} value={template.id}>
                  {template.isDefault ? `${template.name}（默认）` : template.name}
                </SelectItem>
              ))}
              {selectedTemplateId && (
                <>
                  <SelectSeparator />
                  <SelectItem value={CLEAR_SELECTION}>清空选择</SelectItem>
                </>
              )}
            </SelectContent>
          </Select>

          <Button
            type="button"
            variant="outline"
            size="sm"
            className="rounded-full"
            disabled={!selectedTemplateId || applying}
            onClick={() => requestApply(selectedTemplateId)}
          >
            {applying ? <Loader2Icon className="animate-spin" aria-hidden /> : <SparklesIcon aria-hidden />}
            套用到今天
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="rounded-full"
            onClick={() => setManagerOpen(true)}
          >
            <NotebookPenIcon aria-hidden />
            管理模板
          </Button>
        </div>

        <div className="mt-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor={`${id}-content`}>工作日志</Label>
            <span aria-live="polite" className="text-xs text-muted-foreground">
              {saveLabel}
            </span>
          </div>
          <Textarea
            id={`${id}-content`}
            value={content}
            rows={12}
            maxLength={MAX_JOURNAL_CONTENT_LENGTH}
            placeholder="今天做了什么、卡在哪里、明天打算怎么走…（支持 Markdown）"
            className="min-h-48 leading-relaxed"
            onChange={(event) => handleContentChange(event.target.value)}
          />
        </div>
      </div>

      {/* 覆盖确认：受控弹窗，确认后立即收起，结果由 toast 承载 */}
      <AlertDialog
        open={pendingTemplate !== null}
        onOpenChange={(open) => {
          if (!open) setPendingTemplate(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia>
              <SparklesIcon aria-hidden />
            </AlertDialogMedia>
            <AlertDialogTitle>用「{pendingTemplate?.name}」覆盖今天的日志？</AlertDialogTitle>
            <AlertDialogDescription>
              套用模板会替换今天已有的正文，被替换的内容无法恢复。想保留原稿的话，
              可以先复制一份再套用。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={applying}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={applying}
              onClick={() => {
                if (pendingTemplate) void runApply(pendingTemplate);
              }}
            >
              覆盖并套用
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <TemplateManager
        open={managerOpen}
        onOpenChange={setManagerOpen}
        templates={templateItems}
        onChange={setTemplateItems}
      />
    </section>
  );
}
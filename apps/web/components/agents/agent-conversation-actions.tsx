"use client";

import * as React from "react";
import { PencilIcon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { deleteAgentConversation, updateAgentConversationTitle } from "@/lib/api/agents";
import { toErrorMessage } from "@/lib/api/client";
import { cn } from "@/lib/utils";

/**
 * 会话的「重命名 + 删除」两件套。
 *
 * 侧栏的会话行与工作台页头都能改标题、删会话，两处必须表现一致 ——
 * 保存 / 取消 / 出错 / 焦点归位这些细节写两遍，迟早会出现「侧栏能改、页头改不了」。
 * 所以行为收在这里，两个入口只负责摆位置。
 */

/** 标题最大长度：与服务端 zod 的上限一致，超了服务端会 400 */
const TITLE_MAX_LENGTH = 120;

export type ConversationTitleEditor = {
  editing: boolean;
  draft: string;
  saving: boolean;
  inputRef: React.RefObject<HTMLInputElement | null>;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  setDraft: (value: string) => void;
  start: () => void;
  cancel: () => void;
  save: () => void;
};

/**
 * 会话标题的行内编辑器。
 *
 * 标题默认取首条提问的截断，用户可以改成自己看得懂的名字；留空就是「未命名会话」，
 * 不会被悄悄改回首条提问（那会让人以为编辑没生效）。
 */
export function useConversationTitleEditor(options: {
  conversationId: string | null;
  title: string;
  onSaved: (title: string) => void;
}): ConversationTitleEditor {
  const { conversationId, title, onSaved } = options;
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(title);
  const [saving, setSaving] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const triggerRef = React.useRef<HTMLButtonElement | null>(null);
  /** 保存中的锁：state 更新是异步的，连按两下回车会发两次请求 */
  const savingRef = React.useRef(false);
  /** 编辑态结束后把焦点还给触发按钮（键盘用户不至于掉到页面开头） */
  const focusPendingRef = React.useRef(false);

  React.useEffect(() => {
    if (editing || !focusPendingRef.current) return;
    focusPendingRef.current = false;
    triggerRef.current?.focus();
  }, [editing]);

  const start = React.useCallback(() => {
    setDraft(title);
    setEditing(true);
  }, [title]);

  const cancel = React.useCallback(() => {
    focusPendingRef.current = true;
    setEditing(false);
  }, []);

  const save = React.useCallback(() => {
    if (!conversationId || savingRef.current) return;
    const next = draft.replace(/\s+/g, " ").trim();
    if (next === title) {
      focusPendingRef.current = true;
      setEditing(false);
      return;
    }
    savingRef.current = true;
    setSaving(true);
    void updateAgentConversationTitle(conversationId, next)
      .then((dto) => {
        onSaved(dto.title);
        focusPendingRef.current = true;
        setEditing(false);
        toast.success(dto.title ? "标题已更新" : "已改为未命名会话");
      })
      .catch((error) => {
        toast.error(toErrorMessage(error, "标题没能保存"));
      })
      .finally(() => {
        savingRef.current = false;
        setSaving(false);
      });
  }, [conversationId, draft, onSaved, title]);

  return { editing, draft, saving, inputRef, triggerRef, setDraft, start, cancel, save };
}

/**
 * 标题输入框：回车保存 / Esc 取消 / 失焦保存。
 *
 * 失焦也保存是刻意的 —— 鼠标用户改完字直接点别处就该生效，不必再按一次回车。
 */
export function AgentTitleInput({
  editor,
  className,
}: {
  editor: ConversationTitleEditor;
  className?: string;
}) {
  return (
    <Input
      ref={editor.inputRef}
      value={editor.draft}
      maxLength={TITLE_MAX_LENGTH}
      autoFocus
      aria-label="会话标题"
      onChange={(event) => editor.setDraft(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          editor.save();
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          editor.cancel();
        }
      }}
      onBlur={() => editor.save()}
      className={className}
    />
  );
}

/** 重命名入口：点了才进编辑态，避免整行都是「可点」的歧义 */
export function AgentConversationRenameButton({
  editor,
  className,
}: {
  editor: ConversationTitleEditor;
  className?: string;
}) {
  return (
    <Button
      ref={editor.triggerRef}
      type="button"
      variant="ghost"
      size="icon-sm"
      className={cn("text-muted-foreground hover:text-foreground", className)}
      aria-label="重命名会话"
      title="重命名会话"
      onClick={editor.start}
    >
      <PencilIcon className="size-3.5" aria-hidden />
    </Button>
  );
}

/**
 * 删除入口 + 二次确认。
 *
 * 弹窗是**受控**的：确认按钮里 preventDefault 拦下 Radix 的自动关闭，
 * 等服务端真的删掉了再自己收起来。删失败时弹窗留在原地并显示原因，
 * 不会像非受控弹窗那样「点了没反应」。
 */
export function AgentConversationDeleteButton({
  conversationId,
  title,
  runCount,
  onDeleted,
  className,
}: {
  conversationId: string;
  title: string;
  /** 这条会话聊了几轮：确认文案要说清会连带删掉多少东西 */
  runCount?: number;
  onDeleted: () => void;
  className?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function handleDelete() {
    if (deleting) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteAgentConversation(conversationId);
      setOpen(false);
      onDeleted();
      toast.success("会话已删除");
    } catch (cause) {
      setError(toErrorMessage(cause, "删除失败，请稍后重试"));
    } finally {
      setDeleting(false);
    }
  }

  const rounds = runCount ?? 0;
  const description =
    rounds > 0
      ? `这条会话与里面的 ${rounds} 轮对话会一起删除，且无法恢复。`
      : "这条会话会被删除，且无法恢复。";

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={cn("text-muted-foreground hover:text-destructive", className)}
        aria-label="删除会话"
        title="删除会话"
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      >
        <Trash2Icon className="size-3.5" aria-hidden />
      </Button>

      <AlertDialog
        open={open}
        onOpenChange={(next) => {
          if (!deleting) setOpen(next);
        }}
      >
        <AlertDialogContent className="glass-panel">
          <AlertDialogHeader>
            <AlertDialogTitle>删除「{title.trim() || "未命名会话"}」？</AlertDialogTitle>
            <AlertDialogDescription>{description}</AlertDialogDescription>
          </AlertDialogHeader>
          {error && (
            <p role="alert" className="text-xs leading-relaxed text-destructive">
              {error}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>取消</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              disabled={deleting}
              onClick={(event) => {
                // 受控弹窗：拦下 Radix 的自动关闭，删成功后再自己收（失败则留在原地）
                event.preventDefault();
                void handleDelete();
              }}
            >
              {deleting ? "删除中…" : "确认删除"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** 行内的一对操作按钮（重命名 + 删除） */
export function AgentConversationActions({
  editor,
  conversationId,
  title,
  runCount,
  onDeleted,
  className,
}: {
  editor: ConversationTitleEditor;
  conversationId: string;
  title: string;
  runCount?: number;
  onDeleted: () => void;
  className?: string;
}) {
  return (
    <div className={cn("flex shrink-0 items-center gap-0.5", className)}>
      <AgentConversationRenameButton editor={editor} />
      <AgentConversationDeleteButton
        conversationId={conversationId}
        title={title}
        runCount={runCount}
        onDeleted={onDeleted}
      />
    </div>
  );
}


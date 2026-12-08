"use client";

import * as React from "react";
import { ListChecksIcon, Loader2Icon, NotebookPenIcon } from "lucide-react";
import { toast } from "sonner";
import { useRouter } from "next/navigation";

import { TodoList } from "@/components/journal/todo-list";
import { TodoTemplateManager } from "@/components/journal/todo-template-manager";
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
import { toErrorMessage } from "@/lib/api/client";
import { applyTodoTemplate } from "@/lib/api/journal";
import type { DailyTodoTemplateDto, JournalTodayDto, TodoItemDto } from "@maple/shared";

type TodayTodoPanelProps = {
  initial: JournalTodayDto;
  todoTemplates: DailyTodoTemplateDto[];
};

/**
 * 下拉框里的「清空选择」项用的哨兵值。
 *
 * Radix Select 不允许 Item 的 value 为空字符串，所以用一个不与真实 id 撞车的哨兵；
 * 选中它时把受控值回写成空字符串，选中项就回到占位文案。
 */
const CLEAR_SELECTION = "__clear__";

/**
 * 待办页：今天的待办清单 + 固定待办模板。
 *
 * - 勾选、编辑、排序都立即保存，改完 router.refresh() 让服务端数据保持一致；
 * - 套用固定待办模板是追加：只合并今天的待办，不会动工作日志正文；
 * - 待办统计（完成数 / 未完成数）由总览页取数展示，这里只维护清单本身。
 */
export function TodayTodoPanel({ initial, todoTemplates }: TodayTodoPanelProps) {
  const id = React.useId();
  const router = useRouter();
  const day = initial.today;

  const [todos, setTodos] = React.useState<TodoItemDto[]>(initial.entry?.todos ?? []);
  const [todoTemplateItems, setTodoTemplateItems] =
    React.useState<DailyTodoTemplateDto[]>(todoTemplates);
  const [selectedTodoTemplateId, setSelectedTodoTemplateId] = React.useState("");
  const [applyingTodos, setApplyingTodos] = React.useState(false);
  const [todoManagerOpen, setTodoManagerOpen] = React.useState(false);

  function handleTodosChange(next: TodoItemDto[]) {
    setTodos(next);
    router.refresh();
  }

  /** 把固定待办模板追加到今天；只合并待办，不碰工作日志正文 */
  async function handleApplyTodoTemplate() {
    const template = todoTemplateItems.find((item) => item.id === selectedTodoTemplateId);
    if (!template || applyingTodos) return;

    setApplyingTodos(true);
    try {
      const result = await applyTodoTemplate({ day, templateId: template.id });
      handleTodosChange(result.entry.todos);

      if (result.added === 0) {
        toast.info(
          result.skipped > 0
            ? `「${template.name}」里的 ${result.skipped} 条今天都已经在待办里了`
            : `「${template.name}」是空模板，没有可加入的待办`,
        );
      } else if (result.skipped > 0) {
        toast.success(`已加入 ${result.added} 条，跳过 ${result.skipped} 条已存在的`);
      } else {
        toast.success(`已加入 ${result.added} 条固定待办`);
      }
    } catch (error) {
      toast.error(toErrorMessage(error));
    } finally {
      setApplyingTodos(false);
    }
  }

  return (
    <section aria-labelledby={`${id}-todo-heading`} className="space-y-4">
      <div className="glass-panel p-5 sm:p-6">
        <h2 id={`${id}-todo-heading`} className="font-serif text-lg font-medium tracking-tight">
          待办清单
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">
          勾选、编辑、排序都立即保存；可以给每条待办写上时间段，总览页的时间轴会按时间把这一天排出来。
        </p>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Label htmlFor={`${id}-todo-template`} className="sr-only">
            选择要套用的固定待办模板
          </Label>
          <Select
            value={selectedTodoTemplateId}
            onValueChange={(next) =>
              setSelectedTodoTemplateId(next === CLEAR_SELECTION ? "" : next)
            }
          >
            <SelectTrigger id={`${id}-todo-template`} className="w-full sm:w-56">
              <SelectValue placeholder="固定待办…" />
            </SelectTrigger>
            <SelectContent>
              {todoTemplateItems.map((template) => (
                <SelectItem key={template.id} value={template.id}>
                  {template.isDefault ? `${template.name}（默认）` : template.name}
                </SelectItem>
              ))}
              {selectedTodoTemplateId && (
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
            disabled={!selectedTodoTemplateId || applyingTodos}
            onClick={() => void handleApplyTodoTemplate()}
          >
            {applyingTodos ? (
              <Loader2Icon className="animate-spin" aria-hidden />
            ) : (
              <ListChecksIcon aria-hidden />
            )}
            加入今天
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="rounded-full"
            onClick={() => setTodoManagerOpen(true)}
          >
            <NotebookPenIcon aria-hidden />
            管理固定待办
          </Button>
        </div>

        <TodoList
          day={day}
          todos={todos}
          onChange={handleTodosChange}
          className="mt-4"
        />
      </div>

      <TodoTemplateManager
        open={todoManagerOpen}
        onOpenChange={setTodoManagerOpen}
        templates={todoTemplateItems}
        onChange={setTodoTemplateItems}
      />
    </section>
  );
}
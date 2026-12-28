"use client";

import * as React from "react";
import {
  FileArchiveIcon,
  FileIcon,
  FileTextIcon,
  FolderUpIcon,
  Loader2Icon,
  RotateCcwIcon,
  TerminalIcon,
  UploadIcon,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { createAsset } from "@/lib/api/assets";
import { toErrorMessage } from "@/lib/api/client";
import {
  parseSkillDrop,
  parseSkillFolderInput,
  parseSkillZip,
  SkillArchiveError,
  SKILL_MAIN_FILE,
  type ParsedSkill,
} from "@/lib/skill-archive";
import { cn } from "@/lib/utils";
import type { AssetDto, AssetScope } from "@maple/shared";
import {
  MAX_ASSET_CONTENT_LENGTH,
  MAX_ASSET_FILES,
  MAX_ASSET_TAGS_LENGTH,
  MAX_MEMORY_TITLE_LENGTH,
} from "@maple/shared";

type SkillImportDialogProps = {
  open: boolean;
  onClose: () => void;
  /** 导入成功回调（回传新建的技能，便于父级刷新列表） */
  onImported: (created: AssetDto) => void;
};

/**
 * 技能导入弹窗：只接受单个 zip 包或单个技能文件夹，一次只导入一个技能。
 *
 * 技能本质是一个目录（SKILL.md 主内容 + scripts/ references/ 等附属文件），
 * 手工逐个新建附件很容易与本地目录脱节，因此新建技能统一走导入：
 * - 浏览器本地解析（lib/skill-archive.ts），不落临时文件；
 * - 解析成功先预览主文件 / 附属文件清单，再一次性 POST /assets（files 与主内容同事务创建）；
 * - 一次只能导入一个技能：解析器会拒绝包含多个 SKILL.md 的输入。
 */
export function SkillImportDialog({ open, onClose, onImported }: SkillImportDialogProps) {
  const id = React.useId();
  const zipInputRef = React.useRef<HTMLInputElement>(null);
  const folderInputRef = React.useRef<HTMLInputElement | null>(null);

  const [parsed, setParsed] = React.useState<ParsedSkill | null>(null);
  const [parsing, setParsing] = React.useState(false);
  const [dragging, setDragging] = React.useState(false);
  const [parseError, setParseError] = React.useState<string | null>(null);

  const [title, setTitle] = React.useState("");
  const [scope, setScope] = React.useState<AssetScope>("user");
  const [tags, setTags] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [submitError, setSubmitError] = React.useState<string | null>(null);

  // React 19 的 input 类型没有 webkitdirectory，用回调 ref 直接打属性
  const setFolderInputRef = React.useCallback((el: HTMLInputElement | null) => {
    folderInputRef.current = el;
    if (el) {
      el.setAttribute("webkitdirectory", "");
      el.setAttribute("directory", "");
    }
  }, []);

  // 每次打开都从干净状态开始，避免残留上一次解析结果
  React.useEffect(() => {
    if (!open) return;
    setParsed(null);
    setParsing(false);
    setDragging(false);
    setParseError(null);
    setTitle("");
    setScope("user");
    setTags("");
    setSaving(false);
    setSubmitError(null);
  }, [open]);

  // 弹窗打开期间阻止浏览器对拖入文件的默认处理（拖到遮罩外松手也不会直接打开文件）
  React.useEffect(() => {
    if (!open) return;
    const prevent = (event: DragEvent) => event.preventDefault();
    window.addEventListener("dragover", prevent);
    window.addEventListener("drop", prevent);
    return () => {
      window.removeEventListener("dragover", prevent);
      window.removeEventListener("drop", prevent);
    };
  }, [open]);

  async function runParse(task: () => Promise<ParsedSkill>) {
    setParsing(true);
    setParseError(null);
    setSubmitError(null);
    try {
      const result = await task();
      setParsed(result);
      setTitle(result.suggestedTitle.slice(0, MAX_MEMORY_TITLE_LENGTH));
    } catch (err) {
      setParsed(null);
      setParseError(
        err instanceof SkillArchiveError
          ? err.message
          : "解析失败，请确认上传的是有效的 zip 压缩包或包含 SKILL.md 的技能文件夹",
      );
    } finally {
      setParsing(false);
    }
  }

  function handleZipChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!/\.zip$/i.test(file.name)) {
      setParseError("仅支持导入 zip 压缩包或技能文件夹");
      return;
    }
    void runParse(() => parseSkillZip(file));
  }

  function handleFolderChange(event: React.ChangeEvent<HTMLInputElement>) {
    const files = event.target.files;
    if (!files || files.length === 0) return;
    const list = Array.from(files);
    event.target.value = "";
    void runParse(() => parseSkillFolderInput(list));
  }

  function handleDrop(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    if (parsing || saving) return;
    const dataTransfer = event.dataTransfer;
    void runParse(() => parseSkillDrop(dataTransfer));
  }

  function handleReselect() {
    setParsed(null);
    setParseError(null);
    setSubmitError(null);
    setTitle("");
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!parsed || parsing || saving) return;

    setSaving(true);
    setSubmitError(null);
    try {
      const created = await createAsset({
        type: "skill",
        title: title.trim(),
        content: parsed.content,
        scope,
        tags: tags.trim(),
        sourceHarness: "web",
        files: parsed.files.map((file) => ({
          path: file.path,
          content: file.content,
          isExecutable: file.isExecutable,
        })),
      });
      toast.success("技能已导入", {
        description: title.trim() || parsed.suggestedTitle || undefined,
      });
      onImported(created);
      onClose();
    } catch (err) {
      setSubmitError(toErrorMessage(err, "导入失败，请稍后重试"));
    } finally {
      setSaving(false);
    }
  }

  const busy = parsing || saving;

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !saving) onClose();
      }}
    >
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>导入技能</DialogTitle>
          <DialogDescription>
            上传单个技能文件夹或 zip 压缩包，自动识别 {SKILL_MAIN_FILE} 作为主内容、其余文件作为附属文件。一次只能导入一个技能。
          </DialogDescription>
        </DialogHeader>

        <form
          onSubmit={handleSubmit}
          className="space-y-4"
          noValidate
          // 拖到拖拽区外松手时兜底拦一下，避免浏览器直接打开文件跳走页面
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => event.preventDefault()}
        >
          {parsed ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  已识别技能「{parsed.rootName}」，确认信息后导入。
                </p>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="shrink-0 rounded-full text-xs"
                  disabled={busy}
                  onClick={handleReselect}
                >
                  <RotateCcwIcon aria-hidden />
                  重新选择
                </Button>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor={`${id}-title`}>标题</Label>
                <Input
                  id={`${id}-title`}
                  value={title}
                  maxLength={MAX_MEMORY_TITLE_LENGTH}
                  placeholder="给这个技能起个简洁的标题"
                  onChange={(event) => setTitle(event.target.value)}
                  disabled={saving}
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-scope`}>作用域</Label>
                  <Select
                    value={scope}
                    onValueChange={(value) => setScope(value as AssetScope)}
                    disabled={saving}
                  >
                    <SelectTrigger id={`${id}-scope`} className="w-full" aria-label="作用域">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="user">用户级：所有项目生效</SelectItem>
                      <SelectItem value="project">项目级：仅当前项目</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-tags`}>标签</Label>
                  <Input
                    id={`${id}-tags`}
                    value={tags}
                    maxLength={MAX_ASSET_TAGS_LENGTH}
                    placeholder="逗号分隔，如 前端, 规范"
                    className="font-mono text-xs"
                    onChange={(event) => setTags(event.target.value)}
                    disabled={saving}
                  />
                </div>
              </div>

              {/* 导入预览：主文件 + 附属文件清单 */}
              <div className="rounded-[var(--radius-lg)] border border-border/60 bg-muted/20">
                <div className="flex items-center gap-2 border-b border-border/60 px-3 py-2 text-xs">
                  <FileTextIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
                  <span className="font-mono font-medium">{SKILL_MAIN_FILE}</span>
                  <span className="rounded bg-primary/10 px-1 py-0.5 text-[0.6rem] font-medium text-primary">
                    主内容
                  </span>
                  <span className="ml-auto text-muted-foreground tabular-nums">
                    {parsed.content.length} / {MAX_ASSET_CONTENT_LENGTH}
                  </span>
                </div>
                <div className="px-3 py-2 text-xs">
                  <p className="text-muted-foreground">
                    附属文件 {parsed.files.length} / {MAX_ASSET_FILES}
                  </p>
                  {parsed.files.length > 0 ? (
                    <ul className="mt-1.5 max-h-36 space-y-0.5 overflow-y-auto">
                      {parsed.files.map((file) => (
                        <li key={file.path} className="flex items-center gap-2">
                          {file.isExecutable ? (
                            <TerminalIcon
                              className="size-3.5 shrink-0 text-muted-foreground"
                              aria-hidden
                            />
                          ) : (
                            <FileIcon
                              className="size-3.5 shrink-0 text-muted-foreground"
                              aria-hidden
                            />
                          )}
                          <span className="truncate font-mono" title={file.path}>
                            {file.path}
                          </span>
                          {file.isExecutable ? (
                            <span className="shrink-0 rounded bg-muted px-1 py-0.5 text-[0.6rem] text-muted-foreground">
                              可执行
                            </span>
                          ) : null}
                          <span className="ml-auto shrink-0 text-muted-foreground tabular-nums">
                            {file.content.length}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-1 text-muted-foreground">没有附属文件</p>
                  )}
                </div>
              </div>
            </>
          ) : (
            <>
              <input
                ref={zipInputRef}
                type="file"
                accept=".zip,application/zip"
                className="hidden"
                onChange={handleZipChange}
              />
              <input
                ref={setFolderInputRef}
                type="file"
                className="hidden"
                onChange={handleFolderChange}
              />

              <div
                onDragOver={(event) => {
                  event.preventDefault();
                  if (!busy) setDragging(true);
                }}
                onDragLeave={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                    setDragging(false);
                  }
                }}
                onDrop={handleDrop}
                className={cn(
                  "flex flex-col items-center justify-center gap-2 rounded-[var(--radius-lg)] border border-dashed px-4 py-8 text-center transition-colors",
                  dragging
                    ? "border-primary bg-primary/5"
                    : "border-border/70 bg-muted/20",
                )}
              >
                {parsing ? (
                  <span className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2Icon className="size-4 animate-spin" aria-hidden />
                    解析中…
                  </span>
                ) : (
                  <>
                    <UploadIcon className="size-5 text-muted-foreground" aria-hidden />
                    <p className="text-sm text-muted-foreground">
                      把 zip 压缩包或技能文件夹拖到这里
                    </p>
                    <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="rounded-full"
                        disabled={busy}
                        onClick={() => zipInputRef.current?.click()}
                      >
                        <FileArchiveIcon aria-hidden />
                        选择 zip
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="rounded-full"
                        disabled={busy}
                        onClick={() => folderInputRef.current?.click()}
                      >
                        <FolderUpIcon aria-hidden />
                        选择文件夹
                      </Button>
                    </div>
                  </>
                )}
              </div>

              <p className="text-xs leading-relaxed text-muted-foreground">
                技能文件夹需包含 {SKILL_MAIN_FILE}；附件仅支持纯文本，单个文件 ≤ {MAX_ASSET_CONTENT_LENGTH}{" "}
                字符、最多 {MAX_ASSET_FILES} 个。隐藏项、node_modules 与 __MACOSX 会被自动跳过。
              </p>

              {parseError ? (
                <p
                  role="alert"
                  className="rounded-[var(--radius-md)] border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs leading-relaxed break-words text-destructive"
                >
                  {parseError}
                </p>
              ) : null}
            </>
          )}

          {submitError ? (
            <p
              role="alert"
              className="rounded-[var(--radius-md)] border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs leading-relaxed break-words text-destructive"
            >
              {submitError}
            </p>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="rounded-full"
              onClick={onClose}
              disabled={saving}
            >
              取消
            </Button>
            <Button
              type="submit"
              size="sm"
              className="rounded-full"
              disabled={!parsed || busy}
            >
              {saving ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
              {saving ? "导入中…" : "导入技能"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

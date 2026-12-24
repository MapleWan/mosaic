"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  ChevronDownIcon,
  FilterIcon,
  Loader2Icon,
  PlusIcon,
  Trash2Icon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";

import { EmptyState } from "@/components/post/empty-state";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { AssetEditor, type AssetEditorMode } from "./asset-editor";
import { MemoryCard } from "./memory-card";
import { PromoteDialog } from "./promote-dialog";
import { SkillImportDialog } from "./skill-import-dialog";
import { CATEGORY_LABEL, SCOPE_LABEL, STATUS_LABEL } from "./asset-meta";
import {
  deleteAsset,
  discardAsset,
  getMemories,
  getRules,
  getSkills,
  promoteAsset,
  updateAsset,
} from "@/lib/api/assets";
import { toErrorMessage } from "@/lib/api/client";
import type {
  AssetDto,
  AssetScope,
  AssetStatus,
  AssetType,
  MemoryCategory,
  Paginated,
} from "@maple/shared";
import {
  ASSET_SCOPES,
  ASSET_STATUSES,
  MEMORY_CATEGORIES,
} from "@maple/shared";

type AssetListProps = {
  type: Extract<AssetType, "memory" | "rule" | "skill">;
  initialData: Paginated<AssetDto>;
};

const FETCHERS = {
  memory: getMemories,
  rule: getRules,
  skill: getSkills,
} as const;

const TYPE_LABEL: Record<AssetListProps["type"], string> = {
  memory: "记忆",
  rule: "规则",
  skill: "技能",
};

type FilterKey = "category" | "scope" | "status";

type FilterOption = { value: string; label: string };

/**
 * 单维度筛选下拉：未选择时只写维度名（「状态 ⌄」），选中后才追加当前值（「状态 · 待确认」）
 * 并以主题色胶囊点亮；点开是单选菜单，首项「全部{维度}」用于复位该维度。
 *
 * 早期版本把 12 枚 chip 全平铺，换两三行、主次不分；改成下拉后又给每枚胶囊固定写
 * 「全部」，三行重复字把条子撑成一排表单标签，读起来全是噪音。「全部」本来就是默认态，
 * 不必反复声明——只在真有条件时说出条件，安静才是这条工具栏该有的样子。
 *
 * 触发胶囊不能再叠 `data-[state=open]:bg-*` 这类背景工具类：Tailwind 的 utilities 层
 * 无条件压过 globals.css 的 components 层，展开时会把 .bar-pill[data-active] 的主题色
 * 填充刷成浅灰，而白字（--primary-foreground）没人覆盖，激活胶囊看着像禁用态。
 * 展开反馈交给 chevron 旋转就够。键盘导航 / 焦点管理由 Radix DropdownMenu 负责，
 * 当前值仍留在 aria-label 里给读屏。
 */
function FilterMenu({
  dimension,
  value,
  options,
  onChange,
}: {
  dimension: string;
  value: string | null;
  options: FilterOption[];
  onChange: (value: string | null) => void;
}) {
  const selected = options.find((option) => option.value === value);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`按${dimension}筛选（当前：${selected?.label ?? "全部"}）`}
        data-active={selected ? "true" : undefined}
        className="bar-pill group gap-1 !px-2.5 !py-1.5 text-xs focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <span>{dimension}</span>
        {selected ? (
          <>
            <span aria-hidden className="opacity-60">
              ·
            </span>
            <span className="font-medium">{selected.label}</span>
          </>
        ) : null}
        <ChevronDownIcon
          className="size-3 shrink-0 opacity-60 transition-transform duration-[var(--motion-standard)] ease-[var(--ease-maple)] group-data-[state=open]:rotate-180"
          aria-hidden
        />
      </DropdownMenuTrigger>
      {/* 不写死宽度：DropdownMenuContent 默认跟随触发胶囊（min-w-32 兜底），
          菜单比胶囊还窄会显得错位，尤其激活后胶囊变宽的时候 */}
      <DropdownMenuContent align="start">
        <DropdownMenuRadioGroup
          value={value ?? "all"}
          onValueChange={(next) => onChange(next === "all" ? null : next)}
        >
          <DropdownMenuRadioItem value="all">全部{dimension}</DropdownMenuRadioItem>
          {options.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={option.value}>
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * 通用资产列表（记忆 / 规则 / 技能共用）。
 *
 * - 顶部筛选条：凹槽只包住内容（不通栏），类别（仅记忆）、作用域、状态各收进一个下拉，
 *   未选择的维度只显示维度名，选中后以主题色胶囊写出当前条件；切换即重新拉取（page 归 1）；
 *   有激活条件时条内追加「清除筛选」一次复位全部条件，条子右侧用总条数填补留白；
 * - 列表项复用 MemoryCard，按状态与类型渲染不同操作；每行带版本号与来源标记；
 *   标题 / 「查看全文」打开查看弹窗，铅笔直接进入编辑弹窗（skill 两者都跳全页编辑器）；
 * - 新建：rule 在筛选条右侧提供「新建规则」弹窗；skill 只支持导入（zip 或技能文件夹，
 *   一次一个），走 SkillImportDialog 解析主文件 + 附属文件后一次性创建；
 *   memory 由 agent 捕获，无手动新建；
 * - 查看 / 编辑：memory / rule 走 AssetEditor 弹窗（查看态可一键切编辑，编辑保存后回查看态）；
 *   skill 跳转 /assets/skills/:id 全页编辑器
 *   （SKILL.md + 附属文件 + 版本历史的编辑面远大于弹窗，不再走 Dialog）；
 * - 删除走 AlertDialog 确认、晋升走 PromoteDialog；
 * - 任一写操作成功后乐观更新本地列表并 router.refresh() 同步服务端统计。
 */
export function AssetList({ type, initialData }: AssetListProps) {
  const router = useRouter();
  const fetcher = FETCHERS[type];

  const [data, setData] = React.useState<Paginated<AssetDto>>(initialData);
  const [page, setPage] = React.useState(1);
  const [category, setCategory] = React.useState<MemoryCategory | null>(null);
  const [scope, setScope] = React.useState<AssetScope | null>(null);
  const [status, setStatus] = React.useState<AssetStatus | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [busyId, setBusyId] = React.useState<string | null>(null);

  const [editorTarget, setEditorTarget] = React.useState<{
    asset: AssetDto;
    mode: AssetEditorMode;
  } | null>(null);
  /** 新建模式下的资产类型（仅 rule，技能只支持导入）；非空即打开 AssetEditor 的新建弹窗 */
  const [createTarget, setCreateTarget] = React.useState<"rule" | null>(null);
  /** 技能导入弹窗开关（zip 包或技能文件夹，一次一个技能） */
  const [importOpen, setImportOpen] = React.useState(false);
  /** 写操作后强制重拉列表：page / 筛选不变时也能刷新 */
  const [refreshKey, setRefreshKey] = React.useState(0);
  const [deleteTarget, setDeleteTarget] = React.useState<AssetDto | null>(null);
  const [promoteTarget, setPromoteTarget] = React.useState<AssetDto | null>(null);
  const [deleting, setDeleting] = React.useState(false);
  const [promoting, setPromoting] = React.useState(false);

  /** skill 不再走弹窗：标题 / 铅笔都跳全页编辑器 */
  const openSkillEditor = React.useCallback(
    (asset: AssetDto) => router.push(`/assets/skills/${asset.id}`),
    [router],
  );

  // 首屏用服务端数据；筛选 / 翻页变化时客户端重新拉取
  const isFirstRender = React.useRef(true);
  React.useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    let cancelled = false;
    setLoading(true);
    fetcher({ page, pageSize: data.pageSize || 20, ...(category ? { category } : {}), ...(scope ? { scope } : {}), ...(status ? { status } : {}) })
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((err) => {
        if (!cancelled) toast.error(toErrorMessage(err, "加载失败，请稍后重试"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [page, category, scope, status, fetcher, data.pageSize, refreshKey]);

  function updateFilter(key: FilterKey, value: string | null) {
    setPage(1);
    if (key === "category") setCategory(value as MemoryCategory | null);
    if (key === "scope") setScope(value as AssetScope | null);
    if (key === "status") setStatus(value as AssetStatus | null);
  }

  const hasFilter = category !== null || scope !== null || status !== null;

  function clearFilters() {
    setPage(1);
    setCategory(null);
    setScope(null);
    setStatus(null);
  }

  /** 把服务端返回的更新合并进当前列表（状态变化可能使它脱离当前筛选，直接移除更安全） */
  function patchItem(updated: AssetDto) {
    setData((prev) => ({
      ...prev,
      items: prev.items.map((item) => (item.id === updated.id ? updated : item)),
    }));
  }

  function removeItem(id: string) {
    setData((prev) => ({ ...prev, items: prev.items.filter((item) => item.id !== id) }));
    setEditorTarget((prev) => (prev && prev.asset.id === id ? null : prev));
  }

  async function handleDiscard(asset: AssetDto) {
    setBusyId(asset.id);
    try {
      await discardAsset(asset.id);
      removeItem(asset.id);
      toast.success("已丢弃");
      router.refresh();
    } catch (err) {
      toast.error(toErrorMessage(err, "操作失败，请稍后重试"));
    } finally {
      setBusyId(null);
    }
  }

  async function handleArchive(asset: AssetDto) {
    setBusyId(asset.id);
    try {
      const updated = await updateAsset(asset.id, { status: "archived" });
      patchItem(updated);
      toast.success("已归档");
      router.refresh();
    } catch (err) {
      toast.error(toErrorMessage(err, "归档失败，请稍后重试"));
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await deleteAsset(deleteTarget.id);
      removeItem(deleteTarget.id);
      toast.success("已删除");
      setDeleteTarget(null);
      router.refresh();
    } catch (err) {
      toast.error(toErrorMessage(err, "删除失败，请稍后重试"));
    } finally {
      setDeleting(false);
    }
  }

  async function handlePromote(asset: AssetDto) {
    setPromoting(true);
    try {
      const rule = await promoteAsset(asset.id);
      patchItem(asset);
      toast.success("已晋升为规则", { description: rule.title || undefined });
      setPromoteTarget(null);
      router.refresh();
    } catch (err) {
      toast.error(toErrorMessage(err, "晋升失败，请稍后重试"));
    } finally {
      setPromoting(false);
    }
  }

  const items = data.items;
  const totalPages = Math.max(1, data.totalPages);

  return (
    <div className="space-y-5">
      {/* 筛选条：凹槽贴合内容，左侧漏斗图标点明用途；右侧总条数填补通栏留白 */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="glass-bar-inline flex flex-wrap items-center gap-1 p-1.5">
          <FilterIcon
            className="ml-1 mr-0.5 size-3.5 shrink-0 text-muted-foreground/70"
            aria-hidden
          />

          {type === "memory" ? (
            <FilterMenu
              dimension="类别"
              value={category}
              options={MEMORY_CATEGORIES.map((value) => ({
                value,
                label: CATEGORY_LABEL[value],
              }))}
              onChange={(value) => updateFilter("category", value)}
            />
          ) : null}

          <FilterMenu
            dimension="作用域"
            value={scope}
            options={ASSET_SCOPES.map((value) => ({ value, label: SCOPE_LABEL[value] }))}
            onChange={(value) => updateFilter("scope", value)}
          />

          <FilterMenu
            dimension="状态"
            value={status}
            options={ASSET_STATUSES.map((value) => ({ value, label: STATUS_LABEL[value] }))}
            onChange={(value) => updateFilter("status", value)}
          />

          {hasFilter ? (
            <button
              type="button"
              onClick={clearFilters}
              className="bar-pill gap-1.5 !px-2.5 !py-1.5 text-xs focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <XIcon className="size-3" aria-hidden />
              清除筛选
            </button>
          ) : null}
        </div>

        {/* 总条数跟着筛选条件变，放在筛选条同一行更贴语境；分页区因此只留页码 */}
        <div className="ml-auto flex flex-wrap items-center gap-3">
          {type === "skill" ? (
            <Button
              type="button"
              size="sm"
              className="rounded-full"
              onClick={() => setImportOpen(true)}
            >
              <UploadIcon aria-hidden />
              导入技能
            </Button>
          ) : type === "rule" ? (
            <Button
              type="button"
              size="sm"
              className="rounded-full"
              onClick={() => setCreateTarget("rule")}
            >
              <PlusIcon aria-hidden />
              新建{TYPE_LABEL[type]}
            </Button>
          ) : null}
          <p className="text-xs text-muted-foreground tabular-nums">共 {data.total} 条</p>
        </div>
      </div>

      {/* 列表 */}
      <div className="relative">
        {loading ? (
          <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-[var(--radius-lg)] bg-background/50 backdrop-blur-[1px]">
            <span className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2Icon className="size-4 animate-spin" aria-hidden />
              加载中…
            </span>
          </div>
        ) : null}

        {items.length === 0 ? (
          <EmptyState
            icon={<FilterIcon className="size-5" />}
            title={
              hasFilter
                ? `没有符合条件的${TYPE_LABEL[type]}`
                : `还没有${TYPE_LABEL[type]}`
            }
            description={
              hasFilter
                ? "换个筛选条件试试，或一键清除筛选。"
                : type === "memory"
                  ? "等待 agent 捕获新的记忆。"
                  : type === "skill"
                    ? "点右上角「导入技能」，上传包含 SKILL.md 的 zip 包或技能文件夹。"
                    : `点右上角「新建${TYPE_LABEL[type]}」自己写一条，创建后立即生效。`
            }
          />
        ) : (
          <ul className="space-y-3">
            {items.map((asset) => (
              <MemoryCard
                key={asset.id}
                asset={asset}
                busy={busyId === asset.id}
                onDiscard={asset.status === "pending" ? handleDiscard : undefined}
                onPromote={type === "memory" ? (a) => setPromoteTarget(a) : undefined}
                onOpen={
                  type === "skill"
                    ? openSkillEditor
                    : (a) => setEditorTarget({ asset: a, mode: "view" })
                }
                onEdit={
                  type === "skill"
                    ? openSkillEditor
                    : (a) => setEditorTarget({ asset: a, mode: "edit" })
                }
                openTitle={type === "skill" ? "打开编辑器" : undefined}
                moreLabel={type === "skill" ? "打开编辑器" : undefined}
                onArchive={handleArchive}
                onDelete={(a) => setDeleteTarget(a)}
              />
            ))}
          </ul>
        )}
      </div>

      {/* 分页 */}
      {data.total > (data.pageSize || 20) ? (
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground tabular-nums">
            第 {data.page} / {totalPages} 页
          </p>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="rounded-full"
              disabled={page <= 1 || loading}
              onClick={() => setPage((prev) => Math.max(1, prev - 1))}
            >
              上一页
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="rounded-full"
              disabled={page >= totalPages || loading}
              onClick={() => setPage((prev) => Math.min(totalPages, prev + 1))}
            >
              下一页
            </Button>
          </div>
        </div>
      ) : null}

      {/* 查看 / 编辑 / 新建弹窗（memory / rule 走弹窗；skill 已改走全页编辑器） */}
      <AssetEditor
        asset={editorTarget?.asset ?? null}
        initialMode={editorTarget?.mode ?? "edit"}
        createType={createTarget}
        onClose={() => {
          setEditorTarget(null);
          setCreateTarget(null);
        }}
        onSaved={(saved) => {
          if (createTarget) {
            // 新建规则：回到第一页重新拉取（新条目在列表顶部）
            setPage(1);
            setRefreshKey((key) => key + 1);
            router.refresh();
            return;
          }
          patchItem(saved);
          router.refresh();
        }}
      />

      {/* 技能导入弹窗（zip / 文件夹，一次一个技能） */}
      <SkillImportDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={() => {
          setPage(1);
          setRefreshKey((key) => key + 1);
          router.refresh();
        }}
      />

      {/* 晋升弹窗 */}
      <PromoteDialog
        asset={promoteTarget}
        busy={promoting}
        onConfirm={handlePromote}
        onClose={() => setPromoteTarget(null)}
      />

      {/* 删除确认 */}
      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open && !deleting) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia>
              <Trash2Icon aria-hidden />
            </AlertDialogMedia>
            <AlertDialogTitle>删除这条{TYPE_LABEL[type]}？</AlertDialogTitle>
            <AlertDialogDescription>
              「{deleteTarget?.title || "未命名"}」将被永久删除，此操作不可撤销。若只想让它不再同步，可改用归档。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deleting}
              onClick={(event) => {
                event.preventDefault();
                void handleDelete();
              }}
            >
              {deleting ? "删除中…" : "确认删除"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

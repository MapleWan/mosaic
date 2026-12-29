"use client";

import { Checkbox } from "radix-ui";
import {
  CheckCheckIcon,
  CheckIcon,
  ChevronDownIcon,
  Loader2Icon,
  MinusIcon,
  PlusIcon,
  RefreshCwIcon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import { ASSET_SCOPES, ASSET_STATUSES, MEMORY_CATEGORIES } from "@maple/shared";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { CATEGORY_LABEL, SCOPE_LABEL, SECTION_LABEL, STATUS_LABEL } from "./asset-meta";
import type { AssetFilters, AssetSection } from "./asset-query";

export function AssetCheckbox({
  checked,
  disabled,
  label,
  onChange,
}: {
  checked: boolean | "indeterminate";
  disabled: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <Checkbox.Root
      checked={checked}
      disabled={disabled}
      aria-label={label}
      title={label}
      onCheckedChange={(next) => onChange(next === true)}
      className="relative grid size-4 shrink-0 cursor-pointer place-items-center rounded-[5px] border border-muted-foreground/50 bg-card text-primary-foreground transition-colors outline-none after:absolute after:-inset-2 hover:border-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-default data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary"
    >
      <Checkbox.Indicator>
        {checked === "indeterminate" ? <MinusIcon className="size-3.5" /> : <CheckIcon className="size-3.5" />}
      </Checkbox.Indicator>
    </Checkbox.Root>
  );
}

function FilterMenu<T extends string>({
  label,
  value,
  options,
  labels,
  onChange,
}: {
  label: string;
  value?: T;
  options: readonly T[];
  labels: Record<T, string>;
  onChange: (next?: T) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label={`按${label}筛选（当前：${value ? labels[value] : "全部"}）`}
          className={cn(
            "group h-9 cursor-pointer gap-0.5 px-1.5 text-muted-foreground sm:h-8 sm:gap-1 sm:px-2",
            value && "bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary",
          )}
        >
          {value ? labels[value] : label}
          <ChevronDownIcon className="size-3.5 opacity-75 transition-transform group-data-[state=open]:rotate-180" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup
          value={value ?? "all"}
          onValueChange={(next) => onChange(options.find((option) => option === next))}
        >
          <DropdownMenuRadioItem value="all">全部{label}</DropdownMenuRadioItem>
          {options.map((option) => (
            <DropdownMenuRadioItem key={option} value={option}>
              {labels[option]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type AssetToolbarProps = {
  section: AssetSection;
  filters: AssetFilters;
  total: number;
  pageCount: number;
  selected: number;
  busy: boolean;
  batching: boolean;
  onToggleAll: (checked: boolean) => void;
  onBatchConfirm: () => void;
  onFilter: (filters: AssetFilters) => void;
  onRefresh: () => void;
  onCreate: () => void;
};

export function AssetToolbar({
  section,
  filters,
  total,
  pageCount,
  selected,
  busy,
  batching,
  onToggleAll,
  onBatchConfirm,
  onFilter,
  onRefresh,
  onCreate,
}: AssetToolbarProps) {
  const allSelected = selected > 0 && selected === pageCount;
  const canCreate = section === "rule" || section === "skill";

  return (
    <div
      className={cn(
        "sticky top-16 z-10 flex min-h-15 flex-wrap items-center gap-x-2.5 gap-y-1 rounded-t-xl border-b border-border/80 bg-card/95 px-4 py-2.5 backdrop-blur-xl sm:gap-x-3 sm:px-5 sm:py-3",
        selected > 0 && "bg-accent/95",
      )}
    >
      {section === "inbox" && pageCount > 0 && (
        <AssetCheckbox
          checked={selected && !allSelected ? "indeterminate" : allSelected}
          label={allSelected ? "取消全选" : "全选本页"}
          disabled={busy}
          onChange={onToggleAll}
        />
      )}
      <h2 className="flex items-center gap-1.5 text-[0.9375rem] font-semibold sm:gap-2" aria-live="polite">
        {selected > 0 ? `已选 ${selected} 条` : (
          <>
            {SECTION_LABEL[section]}
            <span className="rounded-md bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-primary tabular-nums">
              {formatNumber(total)}
            </span>
          </>
        )}
      </h2>

      {selected > 0 ? (
        <div className="ml-auto flex items-center gap-1.5">
          <Button size="sm" variant="ghost" className="h-8" disabled={busy} onClick={() => onToggleAll(false)}>
            取消
          </Button>
          <Button size="sm" className="h-8" disabled={busy} onClick={onBatchConfirm}>
            {batching ? <Loader2Icon className="animate-spin" aria-hidden /> : <CheckCheckIcon aria-hidden />}
            {batching ? "确认中…" : "批量确认"}
          </Button>
        </div>
      ) : (
        <>
          <div
            className={cn(
              "ml-auto flex flex-wrap items-center gap-0.5 sm:gap-1",
              section !== "inbox" && "max-sm:order-last max-sm:w-full",
            )}
            inert={busy}
          >
            {(section === "memory" || section === "inbox") && (
              <FilterMenu
                label="类别"
                value={filters.category}
                options={MEMORY_CATEGORIES}
                labels={CATEGORY_LABEL}
                onChange={(category) => onFilter({ ...filters, category })}
              />
            )}
            <FilterMenu
              label="作用域"
              value={filters.scope}
              options={ASSET_SCOPES}
              labels={SCOPE_LABEL}
              onChange={(scope) => onFilter({ ...filters, scope })}
            />
            {section !== "inbox" && (
              <FilterMenu
                label="状态"
                value={filters.status}
                options={ASSET_STATUSES}
                labels={STATUS_LABEL}
                onChange={(status) => onFilter({ ...filters, status })}
              />
            )}
            {(filters.category || filters.scope || filters.status) && (
              <Button
                variant="ghost"
                size="icon"
                className="cursor-pointer text-muted-foreground"
                title="清除筛选"
                aria-label="清除筛选"
                onClick={() => onFilter({})}
              >
                <XIcon aria-hidden />
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon"
              title="刷新列表"
              aria-label="刷新列表"
              onClick={onRefresh}
              className="ml-auto cursor-pointer text-muted-foreground"
            >
              <RefreshCwIcon className={cn("size-3.5", busy && "animate-spin")} aria-hidden />
            </Button>
          </div>

          {canCreate && (
            <Button size="sm" className="h-8 max-sm:ml-auto" onClick={onCreate} disabled={busy}>
              {section === "skill" ? <UploadIcon aria-hidden /> : <PlusIcon aria-hidden />}
              {section === "skill" ? "导入技能" : "新建规则"}
            </Button>
          )}
        </>
      )}
    </div>
  );
}

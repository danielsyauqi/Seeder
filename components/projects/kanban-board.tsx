"use client";

import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { getTextDirection, type Locale } from "@/i18n/config";
import { formatDisplayDate } from "@/i18n/format";
import {
  DndContext,
  DragOverlay,
  DragEndEvent,
  DragStartEvent,
  PointerSensor,
  pointerWithin,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type { CollisionDetection } from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  verticalListSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  ArrowSquareOut,
  CalendarDots,
  ChatCircleText,
  Clock,
  DotsSixVertical,
  GitBranch,
  GitCommit,
  ListChecks,
  MagnifyingGlass,
  X,
} from "@phosphor-icons/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useOptionalProjectWorkspaceUi } from "@/components/projects/project-workspace-ui";
import { SearchSelect } from "@/components/ui/search-select";
import { parseRichText, richTextToPlainText } from "@/lib/rich-text";
import { toast } from "@/lib/toast";
import { cn, formatDate, withSearchParams } from "@/lib/utils";

const UNTAGGED_PHASE_VALUE = "__untagged__";

type TaskPriority = "low" | "medium" | "high";

// A board column = a project's custom status.
export type BoardStatus = {
  id: string;
  name: string;
  color: string;
  isTerminal: boolean;
};

// Synthetic column that catches tasks whose status was deleted/renamed out from
// under them, so a card is never silently dropped from the board.
const UNKNOWN_STATUS_ID = "__unknown_status__";
const UNKNOWN_STATUS: BoardStatus = {
  id: UNKNOWN_STATUS_ID,
  name: "Uncategorized",
  color: "#8a8f98",
  isTerminal: false,
};

export type BoardTask = {
  id: string;
  title: string;
  description: string | null;
  categoryName: string | null;
  categoryColor: string | null;
  labels?: { id: string; name: string; color: string }[];
  phase: string | null;
  hasStatusUpdate?: boolean;
  statusId: string;
  statusName: string;
  statusColor: string;
  isTerminal: boolean;
  priority: TaskPriority;
  dueDate: string | null;
  requestId: string | null;
  requestCode?: string | null;
  assigneeId?: string | null;
  assigneeName?: string | null;
  code?: string | null;
  // ISO timestamp of when the task last entered its current status column.
  statusChangedAt?: string | null;
  subtaskTotal?: number;
  subtaskDone?: number;
  commentCount?: number;
  // Git links resolved from the task's ticket code (VCS sync). The card shows
  // the branch it's being built on and the newest commit that mentions it; all
  // null/0 for projects with no connected repo, and the row is hidden then.
  gitBranchName?: string | null;
  gitBranchState?: "open" | "merged" | "deleted" | null;
  gitCommitSha?: string | null;
  gitCommitCount?: number;
};

// Localized "Entered this column on" date above a card's title.
function formatEnteredLabel(iso: string | null | undefined, locale: Locale) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const value = formatDisplayDate(date, locale);
  return { short: value, full: value };
}

type KanbanBoardProps = {
  projectId: string;
  // The branch the board is showing — sent with reorders so the server only
  // renumbers tasks on this branch (never another branch's cards).
  branchId?: string | null;
  // The project's board columns, in left-to-right order.
  statuses: BoardStatus[];
  tasks: BoardTask[];
  taskHrefBase?: string;
  readOnly?: boolean;
  // When provided (read-only public board), cards become clickable and open a
  // read-only detail view instead of the owner's editable task modal.
  onSelectTask?: (task: BoardTask) => void;
  // Render the search box + filter dropdowns above the board.
  showFilters?: boolean;
  // Cap the board to the top N cards (by board order) until "Show more" is used
  // or a filter narrows the set. Drag is disabled while previewing.
  previewLimit?: number;
  // When set, "Show more" navigates here (e.g. overview → board) instead of
  // expanding the preview in place.
  showMoreHref?: string;
  // Cap each column to ~5 cards' height and scroll the overflow in place
  // (public board) rather than paging with a "Show more" button.
  scrollColumns?: boolean;
  // The project's full label set — so the Label filter lists every label, even
  // ones not yet assigned to a task.
  allLabels?: { id: string; name: string; color: string }[];
  // Render minimal title-only cards (the compact overview "Execution board").
  compactCards?: boolean;
};

// Columns keyed by status id. Order is driven by the `statuses` prop (and the
// orderedColumns helper), not by object key order.
type TaskColumns = Record<string, BoardTask[]>;

// Priority ramp: low recedes (neutral), medium warns (amber), high alerts
// (red). Green is reserved for terminal/done status, not priority.
const priorityCopy: Record<TaskPriority, string> = {
  low: "border-border bg-surface text-muted",
  medium: "border-amber/40 bg-amber/10 text-amber",
  high: "border-danger/40 bg-danger/10 text-danger",
};

function groupTasks(
  tasks: BoardTask[],
  statuses: BoardStatus[],
): TaskColumns {
  const known = new Set(statuses.map((s) => s.id));
  const columns: TaskColumns = {};
  for (const status of statuses) columns[status.id] = [];
  for (const task of tasks) {
    const key = known.has(task.statusId) ? task.statusId : UNKNOWN_STATUS_ID;
    (columns[key] ??= []).push(task);
  }
  return columns;
}

// The ordered list of columns to render: the project's statuses in order, plus a
// trailing "Uncategorized" column only when some task has an unknown status id.
function orderedColumns(
  columns: TaskColumns,
  statuses: BoardStatus[],
): Array<{ status: BoardStatus; items: BoardTask[] }> {
  const result = statuses.map((status) => ({
    status,
    items: columns[status.id] ?? [],
  }));
  const orphans = columns[UNKNOWN_STATUS_ID];
  if (orphans && orphans.length) {
    result.push({ status: UNKNOWN_STATUS, items: orphans });
  }
  return result;
}

// Board collision strategy. `closestCorners` sums the distance to all four
// corners of each droppable, so a TALL column (e.g. an empty status stretched
// to match a column with dozens of cards) has its two far corners drag its
// score down and it never wins — making empty columns impossible to drop into.
// Pointer-based detection picks whatever droppable the cursor is actually
// inside, regardless of its height, which is exactly what a board needs; we
// only fall back to closestCorners when the pointer is in a gap between columns.
const boardCollisionDetection: CollisionDetection = (args) => {
  const pointerCollisions = pointerWithin(args);
  return pointerCollisions.length > 0 ? pointerCollisions : closestCorners(args);
};

// ---------------------------------------------------------------------------
// Board search + filters (client-side, real-time). Replaces the old URL-driven
// phase chips: phase is now one searchable dropdown alongside category, due
// date, label, priority, and assignee. Any active search/filter switches the
// board into a static (non-draggable) view, same as the legacy phase filter.
// ---------------------------------------------------------------------------

const NONE_VALUE = "__none__";

export type BoardFilterState = {
  search: string;
  phase?: string;
  category?: string;
  priority?: string;
  label?: string;
  assignee?: string;
  // Due-date range (yyyy-mm-dd). Either bound is optional: set only `dueFrom`
  // for "due on/after", only `dueTo` for "due on/before", both for a range, or
  // both to the same day for a single date.
  dueFrom?: string;
  dueTo?: string;
};

const EMPTY_FILTERS: BoardFilterState = { search: "" };

function hasActiveFilters(filters: BoardFilterState): boolean {
  return Boolean(
    filters.search.trim() ||
      filters.phase ||
      filters.category ||
      filters.priority ||
      filters.label ||
      filters.assignee ||
      filters.dueFrom ||
      filters.dueTo,
  );
}

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function searchTokens(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

// Highlight every search token inside a string, returning React nodes. Mirrors
// the command bar's highlighter so matches read the same across the app.
function highlightMatches(text: string, tokens: string[]): React.ReactNode {
  if (!tokens.length || !text) return text;
  const pattern = new RegExp(`(${tokens.map(escapeRegex).join("|")})`, "gi");
  const parts = text.split(pattern);
  return parts.map((part, index) => {
    const isMatch =
      part.length > 0 &&
      tokens.some((token) => part.toLowerCase() === token.toLowerCase());
    if (!isMatch) return part;
    return (
      <mark
        key={index}
        className="rounded-[3px] bg-yellow-300/40 px-0.5 text-inherit"
      >
        {part}
      </mark>
    );
  });
}

// Match the UTC calendar dates shown on cards, independent of browser time zone.
function startOfDayMs(dateStr: string): number {
  const [y, m, d] = dateStr.split("-").map(Number);
  return Date.UTC(y, (m ?? 1) - 1, d ?? 1, 0, 0, 0, 0);
}
function endOfDayMs(dateStr: string): number {
  const [y, m, d] = dateStr.split("-").map(Number);
  return Date.UTC(y, (m ?? 1) - 1, d ?? 1, 23, 59, 59, 999);
}

function taskSearchHaystack(task: BoardTask, locale: Locale): string {
  const entered = task.statusChangedAt ? new Date(task.statusChangedAt) : null;
  const due = task.dueDate ? new Date(task.dueDate) : null;
  return [
    task.title,
    task.code ?? "",
    task.phase ?? "",
    task.categoryName ?? "",
    richTextToPlainText(parseRichText(task.description)),
    due ? formatDate(due) : "",
    entered ? formatDate(entered) : "",
    due ? formatDisplayDate(due, locale) : "",
    entered ? formatDisplayDate(entered, locale) : "",
  ]
    .join("  ")
    .toLowerCase();
}

function taskMatchesFilters(
  task: BoardTask,
  filters: BoardFilterState,
  tokens: string[],
  locale: Locale,
): boolean {
  if (tokens.length) {
    const hay = taskSearchHaystack(task, locale);
    if (!tokens.every((token) => hay.includes(token))) return false;
  }
  if (filters.phase) {
    if (filters.phase === UNTAGGED_PHASE_VALUE) {
      if (task.phase) return false;
    } else if (task.phase !== filters.phase) {
      return false;
    }
  }
  if (filters.category) {
    if (filters.category === NONE_VALUE) {
      if (task.categoryName) return false;
    } else if (task.categoryName !== filters.category) {
      return false;
    }
  }
  if (filters.priority && task.priority !== filters.priority) return false;
  if (filters.label) {
    const labels = task.labels ?? [];
    if (filters.label === NONE_VALUE) {
      if (labels.length) return false;
    } else if (!labels.some((label) => label.id === filters.label)) {
      return false;
    }
  }
  if (filters.assignee) {
    if (filters.assignee === NONE_VALUE) {
      if (task.assigneeId) return false;
    } else if (task.assigneeId !== filters.assignee) {
      return false;
    }
  }
  if (filters.dueFrom || filters.dueTo) {
    if (!task.dueDate) return false;
    const due = new Date(task.dueDate).getTime();
    if (filters.dueFrom && due < startOfDayMs(filters.dueFrom)) return false;
    if (filters.dueTo && due > endOfDayMs(filters.dueTo)) return false;
  }
  return true;
}

type FilterOption = { value: string; label: string; sublabel?: string };

// A dropdown is only worth showing when it offers a real choice — not just a
// lone "No category"/"Unassigned"/"Untagged" sentinel (which happens on the
// public board, whose data omits assignees and labels entirely).
function hasRealOptions(options: FilterOption[]): boolean {
  return options.some(
    (option) =>
      option.value !== NONE_VALUE && option.value !== UNTAGGED_PHASE_VALUE,
  );
}

// Derive the option lists for each filter dropdown from the current task set,
// each with a count, so a dimension with no values simply renders no options.
// `allLabels` (the project's full label set) is merged in so a freshly created
// label appears in the filter even before it's assigned to any task.
function buildFilterOptions(
  tasks: BoardTask[],
  t: ReturnType<typeof useTranslations<"Board">>,
  allLabels: { id: string; name: string; color: string }[] = [],
) {
  const phase = new Map<string, number>();
  let untaggedPhase = 0;
  const category = new Map<string, number>();
  let noCategory = 0;
  const priority = new Map<string, number>();
  const label = new Map<string, { name: string; count: number }>();
  let noLabel = 0;
  const assignee = new Map<string, { name: string; count: number }>();
  let unassigned = 0;

  for (const task of tasks) {
    if (task.phase) phase.set(task.phase, (phase.get(task.phase) ?? 0) + 1);
    else untaggedPhase += 1;

    if (task.categoryName)
      category.set(task.categoryName, (category.get(task.categoryName) ?? 0) + 1);
    else noCategory += 1;

    priority.set(task.priority, (priority.get(task.priority) ?? 0) + 1);

    const labels = task.labels ?? [];
    if (labels.length) {
      for (const l of labels) {
        const prev = label.get(l.id);
        label.set(l.id, { name: l.name, count: (prev?.count ?? 0) + 1 });
      }
    } else {
      noLabel += 1;
    }

    if (task.assigneeId && task.assigneeName) {
      // Only offer assignees that resolve to a current project member. A task
      // assigned to someone since removed (no resolved name) isn't a useful
      // filter and would otherwise show up as a duplicate "Assigned" row.
      const prev = assignee.get(task.assigneeId);
      assignee.set(task.assigneeId, {
        name: task.assigneeName,
        count: (prev?.count ?? 0) + 1,
      });
    } else if (!task.assigneeId) {
      unassigned += 1;
    }
  }

  // Surface every project label, not just ones already on a task (count 0 if
  // unused) — so a label you just created shows up in the filter immediately.
  for (const l of allLabels) {
    if (!label.has(l.id)) label.set(l.id, { name: l.name, count: 0 });
  }

  const count = (n: number) => `${n}`;

  const phaseOptions: FilterOption[] = [
    ...Array.from(phase.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([value, n]) => ({ value, label: value, sublabel: count(n) })),
  ];
  if (untaggedPhase)
    phaseOptions.push({
      value: UNTAGGED_PHASE_VALUE,
      label: t("untagged"),
      sublabel: count(untaggedPhase),
    });

  const categoryOptions: FilterOption[] = [
    ...Array.from(category.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([value, n]) => ({ value, label: value, sublabel: count(n) })),
  ];
  if (noCategory)
    categoryOptions.push({
      value: NONE_VALUE,
      label: t("noCategory"),
      sublabel: count(noCategory),
    });

  // Always offer the full Low / Medium / High set (not just priorities present
  // on current tasks), so the choices are stable and predictable.
  const priorityOrder: TaskPriority[] = ["high", "medium", "low"];
  const priorityOptions: FilterOption[] = priorityOrder.map((p) => ({
    value: p,
    label: t(`priorities.${p}`),
    sublabel: count(priority.get(p) ?? 0),
  }));

  const labelOptions: FilterOption[] = [
    ...Array.from(label.entries())
      .sort(([, a], [, b]) => a.name.localeCompare(b.name))
      .map(([value, info]) => ({
        value,
        label: info.name,
        sublabel: count(info.count),
      })),
  ];
  if (noLabel)
    labelOptions.push({
      value: NONE_VALUE,
      label: t("noLabel"),
      sublabel: count(noLabel),
    });

  const assigneeOptions: FilterOption[] = [
    ...Array.from(assignee.entries())
      .sort(([, a], [, b]) => a.name.localeCompare(b.name))
      .map(([value, info]) => ({
        value,
        label: info.name,
        sublabel: count(info.count),
      })),
  ];
  if (unassigned)
    assigneeOptions.push({
      value: NONE_VALUE,
      label: t("unassigned"),
      sublabel: count(unassigned),
    });

  return {
    phase: phaseOptions,
    category: categoryOptions,
    priority: priorityOptions,
    label: labelOptions,
    assignee: assigneeOptions,
  };
}

function BoardFilters({
  filters,
  onChange,
  options,
  resultCount,
  totalCount,
}: {
  filters: BoardFilterState;
  onChange: (next: BoardFilterState) => void;
  options: ReturnType<typeof buildFilterOptions>;
  resultCount: number;
  totalCount: number;
}) {
  const t = useTranslations("Board");
  const set = (patch: Partial<BoardFilterState>) =>
    onChange({ ...filters, ...patch });
  const active = hasActiveFilters(filters);

  return (
    <div className="mb-4 space-y-2">
      <div className="relative">
        <MagnifyingGlass className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
        <input
          type="search"
          value={filters.search}
          onChange={(event) => set({ search: event.target.value })}
          placeholder={t("searchPlaceholder")}
          aria-label={t("search")}
          className="w-full rounded-md border border-border bg-background py-2.5 ps-9 pe-3 text-[13px] text-foreground outline-none transition placeholder:text-muted focus:border-accent"
        />
      </div>

      <div className="flex flex-wrap items-stretch gap-2">
        {hasRealOptions(options.phase) ? (
          <SearchSelect
            className="min-w-[150px] flex-1"
            options={options.phase}
            value={filters.phase}
            onChange={(value) => set({ phase: value })}
            placeholder={t("phase")}
            searchPlaceholder={t("searchPhases")}
            clearLabel={t("allPhases")}
          />
        ) : null}
        {hasRealOptions(options.category) ? (
          <SearchSelect
            className="min-w-[150px] flex-1"
            options={options.category}
            value={filters.category}
            onChange={(value) => set({ category: value })}
            placeholder={t("category")}
            searchPlaceholder={t("searchCategories")}
            clearLabel={t("allCategories")}
          />
        ) : null}
        <div className="flex min-w-[240px] flex-1 items-center gap-2 rounded-md border border-border bg-background px-3 text-[13px] text-foreground">
          <CalendarDots className="size-4 shrink-0 text-muted" />
          <span className="shrink-0 whitespace-nowrap text-muted">{t("due")}</span>
          <input
            type="date"
            dir="ltr"
            value={filters.dueFrom ?? ""}
            max={filters.dueTo || undefined}
            onChange={(event) => set({ dueFrom: event.target.value || undefined })}
            aria-label={t("dueFrom")}
            className="min-w-0 flex-1 bg-transparent py-2 text-foreground outline-none"
          />
          <span className="shrink-0 text-muted">–</span>
          <input
            type="date"
            dir="ltr"
            value={filters.dueTo ?? ""}
            min={filters.dueFrom || undefined}
            onChange={(event) => set({ dueTo: event.target.value || undefined })}
            aria-label={t("dueTo")}
            className="min-w-0 flex-1 bg-transparent py-2 text-foreground outline-none"
          />
          {filters.dueFrom || filters.dueTo ? (
            <button
              type="button"
              onClick={() => set({ dueFrom: undefined, dueTo: undefined })}
              aria-label={t("clearDue")}
              className="shrink-0 text-muted transition hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          ) : null}
        </div>
        {hasRealOptions(options.label) ? (
          <SearchSelect
            className="min-w-[150px] flex-1"
            options={options.label}
            value={filters.label}
            onChange={(value) => set({ label: value })}
            placeholder={t("label")}
            searchPlaceholder={t("searchLabels")}
            clearLabel={t("allLabels")}
          />
        ) : null}
        {hasRealOptions(options.priority) ? (
          <SearchSelect
            className="min-w-[150px] flex-1"
            options={options.priority}
            value={filters.priority}
            onChange={(value) => set({ priority: value })}
            placeholder={t("priority")}
            searchPlaceholder={t("searchPriority")}
            clearLabel={t("allPriorities")}
          />
        ) : null}
        {hasRealOptions(options.assignee) ? (
          <SearchSelect
            className="min-w-[150px] flex-1"
            options={options.assignee}
            value={filters.assignee}
            onChange={(value) => set({ assignee: value })}
            placeholder={t("assignee")}
            searchPlaceholder={t("searchAssignees")}
            clearLabel={t("anyone")}
          />
        ) : null}
      </div>

      {active ? (
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onChange(EMPTY_FILTERS)}
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 py-1.5 text-[12px] font-medium text-muted transition hover:border-border-strong hover:text-foreground"
          >
            <X className="size-3.5" />
            {t("clear")}
          </button>
          <span className="font-mono text-[11px] uppercase tracking-[0.04em] text-muted">
            {t("resultCount", { count: resultCount, total: totalCount })}
          </span>
        </div>
      ) : null}
    </div>
  );
}

// The badge row shown atop a task card: category, labels, phase, and priority.
// Shared by the full card and the compact overview card so they never drift.
function CardBadges({ task }: { task: BoardTask }) {
  const t = useTranslations("Board");
  return (
    <div className="flex flex-wrap gap-1.5">
      {task.categoryName ? (
        <span className="inline-flex items-center rounded-sm border border-accent/40 bg-accent px-1.5 py-0.5 font-mono text-[11px] font-bold uppercase tracking-[0.04em] text-[var(--accent-on)]">
          <bdi>{task.categoryName}</bdi>
        </span>
      ) : null}
      {(task.labels ?? []).map((label) => (
        <span
          key={label.id}
          className="inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-[11px] font-medium text-foreground"
          style={{
            backgroundColor: `${label.color}26`,
            border: `1px solid ${label.color}66`,
          }}
          title={t("label")}
        >
          <span
            aria-hidden
            className="inline-block size-1.5 rounded-full"
            style={{ backgroundColor: label.color }}
          />
          <bdi>{label.name}</bdi>
        </span>
      ))}
      {task.phase ? (
        <span
          className="inline-flex rounded-sm border border-border bg-surface-strong px-1.5 py-0.5 font-mono text-[11px] font-medium uppercase tracking-[0.04em] text-muted"
          title={t("phase")}
        >
          <bdi>{task.phase}</bdi>
        </span>
      ) : null}
      <span
        className={cn(
          "inline-flex rounded-sm border px-1.5 py-0.5 font-mono text-[11px] font-medium uppercase tracking-[0.04em]",
          priorityCopy[task.priority],
        )}
      >
        {t(`priorities.${task.priority}`)}
      </span>
    </div>
  );
}

// The branch this task is being built on and the newest commit mentioning its
// ticket code, both resolved by the VCS sync. Sits inline on the card's badge
// row, and renders nothing unless the task actually has a git link — so boards
// without a connected repo look untouched. The branch is the flexible part:
// it truncates first when the row runs out of room, since the sha is fixed
// width and the whole point of showing it.
function TaskGitLine({ task }: { task: BoardTask }) {
  const t = useTranslations("Board");
  const commitCount = task.gitCommitCount ?? 0;
  if (!task.gitBranchName && !task.gitCommitSha) return null;

  return (
    <span className="flex min-w-0 items-center gap-2 normal-case">
      {task.gitBranchName ? (
        <span
          className={cn(
            "flex min-w-0 items-center gap-1",
            task.gitBranchState === "deleted" && "line-through opacity-60",
          )}
          title={
            task.gitBranchState === "deleted"
              ? t("deletedBranch", { name: task.gitBranchName })
              : t("branch", { name: task.gitBranchName })
          }
        >
          <GitBranch className="size-3.5 shrink-0" />
          <span className="truncate">{task.gitBranchName}</span>
        </span>
      ) : null}
      {task.gitCommitSha ? (
        <span
          className="flex shrink-0 items-center gap-1"
          title={
            commitCount > 1
              ? t("latestCommit", { count: commitCount, sha: task.gitCommitSha })
              : t("linkedCommit", { sha: task.gitCommitSha })
          }
        >
          <GitCommit className="size-3.5" />
          {task.gitCommitSha.slice(0, 7)}
          {commitCount > 1 ? (
            <span className="opacity-70">+{commitCount - 1}</span>
          ) : null}
        </span>
      ) : null}
    </span>
  );
}

function TaskCardSurface({
  task,
  hrefBase,
  onOpen,
  onOpenStatusUpdate,
  dragHandle,
  isDragging = false,
  highlightTokens,
  titleOnly = false,
}: {
  task: BoardTask;
  hrefBase?: string;
  onOpen?: (() => void) | null;
  onOpenStatusUpdate?: (() => void) | null;
  dragHandle?: React.ReactNode;
  isDragging?: boolean;
  highlightTokens?: string[];
  // Compact overview cards: render just the title (keeps the category tint).
  titleOnly?: boolean;
}) {
  const t = useTranslations("Board");
  const locale = useLocale();
  // Card body picks up a soft wash of the category color so tasks read like
  // tinted index cards rather than identical rectangles. Every column uses the
  // same tint strength so a card reads identically in any status (Done cards
  // used to be half-tinted, which made them look washed-out next to the rest).
  // Falls back to plain bg-surface when there's no category color.
  const tintBase = task.categoryColor;
  const tintPercent = 10;
  const cardStyle: React.CSSProperties | undefined = tintBase
    ? {
        backgroundColor: `color-mix(in srgb, ${tintBase} ${tintPercent}%, var(--surface))`,
      }
    : undefined;

  // Compact overview card: badges + title only (no description/dates/footer).
  if (titleOnly) {
    return (
      <article
        className={cn(
          "space-y-2 rounded-md border border-border px-3 py-2.5 shadow-sm transition",
          tintBase ? undefined : "bg-surface",
        )}
        style={cardStyle}
      >
        <CardBadges task={task} />
        <h3 className="text-[13px] font-medium leading-snug text-foreground">
          {highlightTokens?.length
            ? highlightMatches(task.title, highlightTokens)
            : task.title}
        </h3>
      </article>
    );
  }

  return (
    <article
      className={cn(
        "rounded-md border border-border p-3 shadow-sm transition",
        tintBase ? undefined : "bg-surface",
        isDragging && "border-border-strong",
      )}
      style={cardStyle}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-2">
          <CardBadges task={task} />
          {task.code ? (
            <p className="font-mono text-[10px] uppercase tracking-[0.06em] text-muted">
              {task.code}
            </p>
          ) : null}
          {(() => {
            const entered = formatEnteredLabel(task.statusChangedAt, locale);
            if (!entered) return null;
            return (
              <p
                className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.06em] text-muted"
                title={t("inStatusSince", { status: task.statusName, date: entered.full })}
              >
                <Clock className="size-3" />
                {t("since", { date: entered.short })}
              </p>
            );
          })()}
          <h3 className="text-[13px] font-medium leading-snug text-foreground">
            {highlightTokens?.length
              ? highlightMatches(task.title, highlightTokens)
              : task.title}
          </h3>
        </div>

        <div className="flex items-center gap-1">
          {dragHandle}
          {onOpenStatusUpdate ? (
            <button
              type="button"
              onClick={() => onOpenStatusUpdate()}
              onPointerDown={(event) => {
                event.stopPropagation();
              }}
              className={cn(
                "rounded-md border p-1.5 transition",
                task.hasStatusUpdate
                  ? "border-emerald/40 bg-emerald/10 text-emerald"
                  : "border-border bg-background text-muted hover:border-border-strong hover:bg-surface-strong hover:text-foreground",
              )}
            >
              <GitCommit className="size-4" />
              <span className="sr-only">
                {task.hasStatusUpdate ? t("editCommit") : t("publishCommit")}
              </span>
            </button>
          ) : null}
          {onOpen ? (
            <button
              type="button"
              onClick={() => onOpen()}
              onPointerDown={(event) => {
                event.stopPropagation();
              }}
              className="rounded-md border border-border bg-background p-1.5 text-muted transition hover:border-border-strong hover:bg-surface-strong hover:text-foreground"
            >
              <ArrowSquareOut className="size-4" />
              <span className="sr-only">{t("openTask")}</span>
            </button>
          ) : hrefBase ? (
            <Link
              href={withSearchParams(hrefBase, {
                modal: "task",
                task: task.id,
              })}
              onPointerDown={(event) => {
                event.stopPropagation();
              }}
              scroll={false}
              className="rounded-md border border-border bg-background p-1.5 text-muted transition hover:border-border-strong hover:bg-surface-strong hover:text-foreground"
            >
              <ArrowSquareOut className="size-4" />
            </Link>
          ) : null}
        </div>
      </div>

      {task.description ? (() => {
        const preview = richTextToPlainText(parseRichText(task.description));
        return preview ? (
          <p dir="auto" className="mt-2.5 line-clamp-3 break-words text-[13px] leading-6 text-muted">
            {preview}
          </p>
        ) : null;
      })() : null}

      <div className="mt-3 flex items-center justify-between gap-3 font-mono text-[11px] uppercase tracking-[0.04em] text-muted">
        <span className="inline-flex shrink-0 flex-wrap items-center gap-2">
          {task.dueDate ? (
            <span className="inline-flex items-center gap-1">
              <CalendarDots className="size-3.5" />
              {formatDisplayDate(task.dueDate, locale)}
            </span>
          ) : null}
          <span
            className="inline-flex items-center gap-1"
            title={t("subtasksDone")}
          >
            <ListChecks className="size-3.5" />
            {task.subtaskDone ?? 0}/{task.subtaskTotal ?? 0}
          </span>
          <span className="inline-flex items-center gap-1" title={t("comments")}>
            <ChatCircleText className="size-3.5" />
            {task.commentCount ?? 0}
          </span>
        </span>
        <span className="flex min-w-0 items-center justify-end gap-2 text-end">
          <TaskGitLine task={task} />
          {task.requestCode ? (
            <span className="shrink-0">→ {task.requestCode}</span>
          ) : null}
        </span>
      </div>

      {task.assigneeName ? (
        <div
          className="mt-2 inline-flex items-center gap-1.5 rounded-sm border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.04em] text-muted"
          title={t("assignedTo", { name: task.assigneeName })}
        >
          <span className="flex size-4 items-center justify-center rounded-full bg-accent-soft text-[9px] text-accent">
            {task.assigneeName
              .split(/\s+/)
              .filter(Boolean)
              .slice(0, 2)
              .map((p) => p.charAt(0))
              .join("")
              .toUpperCase() || "?"}
          </span>
          {task.assigneeName.split(" ")[0]}
        </div>
      ) : null}
    </article>
  );
}

function SortableTaskCard({
  hrefBase,
  onOpenTask,
  onOpenStatusUpdate,
  task,
}: {
  hrefBase: string;
  onOpenTask?: ((taskId: string) => void) | null;
  onOpenStatusUpdate?: ((taskId: string, isTerminal: boolean) => void) | null;
  task: BoardTask;
}) {
  const t = useTranslations("Board");
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: task.id,
    data: {
      type: "task",
      task,
    },
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        "transition",
        isDragging && "z-10 opacity-35",
      )}
    >
      <TaskCardSurface
        task={task}
        hrefBase={hrefBase}
        onOpen={onOpenTask ? () => onOpenTask(task.id) : null}
        onOpenStatusUpdate={
          onOpenStatusUpdate && task.isTerminal
            ? () => onOpenStatusUpdate(task.id, task.isTerminal)
            : null
        }
        dragHandle={
          <button
            ref={setActivatorNodeRef}
            type="button"
            {...attributes}
            {...listeners}
            aria-label={t("drag", { title: task.title })}
            className="touch-none rounded-md border border-border bg-background p-1.5 text-muted transition hover:border-border-strong hover:bg-surface-strong hover:text-foreground focus-visible:outline-none"
          >
            <DotsSixVertical className="size-4" />
          </button>
        }
      />
    </div>
  );
}

// Column header badge tinted with the status's own swatch color (the same
// PROJECT_SWATCHES palette the picker offers). Colors are validated on write, so
// the inline color-mix values are safe.
function ColumnHeader({
  status,
  count,
}: {
  status: BoardStatus;
  count: number;
}) {
  const t = useTranslations("Board");
  return (
    <div className="mb-3 flex items-center justify-between">
      <span
        className="rounded-sm border px-1.5 py-0.5 font-mono text-[11px] font-medium uppercase tracking-[0.04em]"
        style={{
          borderColor: `color-mix(in srgb, ${status.color} 40%, transparent)`,
          backgroundColor: `color-mix(in srgb, ${status.color} 14%, transparent)`,
          color: status.color,
        }}
      >
        {status.id === UNKNOWN_STATUS_ID ? t("uncategorized") : status.name}
      </span>
      <span className="font-mono text-[11px] text-muted">{count}</span>
    </div>
  );
}

function SortableTaskColumn({
  status,
  items,
  children,
}: {
  status: BoardStatus;
  items: BoardTask[];
  children: React.ReactNode;
}) {
  const { isOver, setNodeRef } = useDroppable({
    id: status.id,
  });

  return (
    <section
      ref={setNodeRef}
      className={cn(
        "flex h-full flex-col rounded-md border border-border bg-surface/60 px-3 py-3 transition",
        isOver && "border-border-strong bg-surface-strong",
      )}
    >
      <ColumnHeader status={status} count={items.length} />
      <SortableContext
        items={items.map((task) => task.id)}
        strategy={verticalListSortingStrategy}
      >
        {/* flex-1 + min-h-0 + overflow-y-auto: the card list fills the column
            and scrolls inside itself when it has more cards than fit. This keeps
            every column the same (capped) height, so the empty drop zone stays
            fully visible and reachable at any row.
            [contain:layout] is load-bearing: this scroller lives inside a flex
            column whose height comes from `flex-1`/`max-height` (not a definite
            height), and Chromium leaks such a nested scroller's layout-overflow
            up to the page scroll container — so a tall column (e.g. 54 Done
            cards) inflates the whole page to ~15000px of empty scroll. Layout
            containment isolates the overflow so only the column scrolls. */}
        <div className="flex min-h-0 flex-1 flex-col space-y-3 overflow-y-auto pe-1 [contain:layout]">
          {children}
        </div>
      </SortableContext>
    </section>
  );
}

function StaticTaskColumn({
  status,
  items,
  children,
  // Cap the card list height (≈ 5 cards) and scroll the overflow in place,
  // instead of paging with a "Show more" button.
  scroll = false,
  // True column total for the header badge. Defaults to items.length, but the
  // preview passes the real total so a capped column (e.g. 5 of 52) still reads
  // its actual count rather than the number of cards rendered.
  count,
}: {
  status: BoardStatus;
  items: BoardTask[];
  children: React.ReactNode;
  scroll?: boolean;
  count?: number;
}) {
  return (
    <section className="flex h-full flex-col rounded-md border border-border bg-surface/60 px-3 py-3">
      <ColumnHeader status={status} count={count ?? items.length} />
      <div
        className={cn(
          // [contain:layout] isolates this scroller's overflow so a tall column
          // scrolls internally instead of leaking its height to the page scroll
          // container (see SortableTaskColumn for the full note).
          "space-y-3 [contain:layout]",
          // Capped-scroll mode (public board) keeps its own height; otherwise
          // grow to fill the (capped) column and scroll cards internally so
          // every column matches the tallest one's height.
          scroll
            ? "max-h-[36rem] overflow-y-auto pe-1"
            : "flex min-h-0 flex-1 flex-col overflow-y-auto pe-1",
        )}
      >
        {children}
      </div>
    </section>
  );
}

export function KanbanBoard({
  projectId,
  branchId,
  statuses,
  tasks,
  taskHrefBase,
  readOnly = false,
  onSelectTask,
  showFilters = false,
  previewLimit,
  showMoreHref,
  scrollColumns = false,
  allLabels,
  compactCards = false,
}: KanbanBoardProps) {
  const t = useTranslations("Board");
  const locale = useLocale();
  const workspaceUi = useOptionalProjectWorkspaceUi();
  const [columns, setColumns] = useState<TaskColumns>(() =>
    groupTasks(tasks, statuses),
  );
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [filters, setFilters] = useState<BoardFilterState>(EMPTY_FILTERS);
  const [expanded, setExpanded] = useState(false);
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8,
      },
    }),
  );
  const hrefBase = taskHrefBase ?? `/projects/${projectId}`;
  const statusById = useMemo(
    () => new Map(statuses.map((s) => [s.id, s])),
    [statuses],
  );
  const filterOptions = useMemo(
    () => buildFilterOptions(tasks, t, allLabels),
    [tasks, t, allLabels],
  );
  const tokens = useMemo(() => searchTokens(filters.search), [filters.search]);
  const isFiltered = hasActiveFilters(filters);

  const flattenedTasks = useMemo(
    () => Object.values(columns).flat(),
    [columns],
  );
  const activeTask = activeTaskId ? findTaskById(flattenedTasks, activeTaskId) : null;

  const persistColumns = async (
    nextColumns: TaskColumns,
    previousColumns: TaskColumns,
  ) => {
    try {
      const response = await fetch("/api/tasks/reorder", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          projectId,
          ...(branchId ? { branchId } : {}),
          // Only persist real columns (skip the synthetic "Uncategorized"
          // orphan bucket — those tasks keep their existing status).
          columns: statuses.map((status) => ({
            statusId: status.id,
            taskIds: (nextColumns[status.id] ?? []).map((task) => task.id),
          })),
        }),
      });
      if (!response.ok) throw new Error("reorder failed");
    } catch {
      // Revert the optimistic move and surface the failure (mirrors the daily
      // planner). The card visibly snapping back IS the success feedback, so a
      // success toast on every drag would just be noise.
      toast(t("saveError"), "danger");
      setColumns(previousColumns);
    }
  };

  const handleDragStart = (event: DragStartEvent) => {
    setActiveTaskId(String(event.active.id));
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveTaskId(null);
    const previousColumns = columns;
    const activeId = String(event.active.id);
    const overId = event.over ? String(event.over.id) : null;

    if (!overId || activeId === overId) {
      return;
    }

    const activeTask = findTaskById(flattenedTasks, activeId);
    const overTask = findTaskById(flattenedTasks, overId);

    if (!activeTask) {
      return;
    }

    const sourceStatus = activeTask.statusId;
    // The drop target is either another card (adopt its column) or a column's
    // own droppable id (the status id).
    const destinationStatus = overTask?.statusId ?? overId;
    const destStatusMeta = statusById.get(destinationStatus);
    // Ignore drops onto something that isn't one of this project's columns.
    if (!destStatusMeta || !columns[sourceStatus]) {
      return;
    }

    const sourceItems = [...columns[sourceStatus]];
    const activeIndex = sourceItems.findIndex((task) => task.id === activeId);

    if (activeIndex === -1) {
      return;
    }

    const movingTask = sourceItems[activeIndex];

    if (sourceStatus === destinationStatus) {
      const overIndex = overTask
        ? sourceItems.findIndex((task) => task.id === overTask.id)
        : sourceItems.length - 1;

      const nextItems = arrayMove(sourceItems, activeIndex, Math.max(overIndex, 0));
      const nextColumns: TaskColumns = {
        ...columns,
        [sourceStatus]: nextItems,
      };

      setColumns(nextColumns);
      void persistColumns(nextColumns, previousColumns);
      return;
    }

    sourceItems.splice(activeIndex, 1);

    const destinationItems = [...(columns[destinationStatus] ?? [])];
    // Carry the destination column's denormalized status fields onto the card so
    // the moved card renders with the new column's name/color/terminal state.
    const nextTask: BoardTask = {
      ...movingTask,
      statusId: destStatusMeta.id,
      statusName: destStatusMeta.name,
      statusColor: destStatusMeta.color,
      isTerminal: destStatusMeta.isTerminal,
    };
    // Dropped onto a specific card → land at that card's slot. Dropped onto the
    // column body (no over-card) → default to the top of the column.
    const insertIndex = overTask
      ? destinationItems.findIndex((task) => task.id === overTask.id)
      : 0;

    destinationItems.splice(Math.max(insertIndex, 0), 0, nextTask);

    const nextColumns: TaskColumns = {
      ...columns,
      [sourceStatus]: sourceItems,
      [destinationStatus]: destinationItems,
    };

    setColumns(nextColumns);
    void persistColumns(nextColumns, previousColumns);
  };

  const handleDragCancel = () => {
    setActiveTaskId(null);
  };

  // Live source columns: the owner board reflects the optimistic drag state;
  // the read-only public board groups straight from the prop.
  const sourceColumns = readOnly ? groupTasks(tasks, statuses) : columns;

  // Filter each column (keyed by status id), preserving the column structure.
  const matchedColumns: TaskColumns = {};
  for (const [statusId, items] of Object.entries(sourceColumns)) {
    matchedColumns[statusId] = items.filter((task) =>
      taskMatchesFilters(task, filters, tokens, locale),
    );
  }
  const resultCount = Object.values(matchedColumns).reduce(
    (sum, items) => sum + items.length,
    0,
  );

  // Preview cap: only when a previewLimit is set, nothing is filtered, and the
  // user hasn't expanded. Cap EACH column to the top N so every status stays
  // represented. Column headers still show each column's true total (see below).
  const previewing = previewLimit != null && !isFiltered && !expanded;
  let displayColumns = matchedColumns;
  let hiddenCount = 0;
  if (previewing && previewLimit != null) {
    displayColumns = {};
    for (const [statusId, items] of Object.entries(matchedColumns)) {
      displayColumns[statusId] = items.slice(0, previewLimit);
    }
    hiddenCount = Object.entries(matchedColumns).reduce(
      (sum, [statusId, items]) =>
        sum + (items.length - (displayColumns[statusId]?.length ?? 0)),
      0,
    );
  }

  // Shared column-track classes: exactly 3 columns fill the width on first
  // look; any extra statuses scroll horizontally. Each column is shrink-0 so
  // flex never squeezes them, and basis grows to fill so 3 always span the
  // track (no upper cap). The 17.5rem floor keeps columns readable on narrow
  // viewports, where 3 then overflow into the horizontal scroll.
  // The track hides its own (bottom) scrollbar; BoardScroll renders a synced
  // proxy bar above the board so the horizontal scrollbar sits at the top.
  const trackClass = "board-scroll-hide flex items-stretch gap-4 overflow-x-auto";
  // NOTE: the calc() spaces are mandatory — `calc((100%-2rem)/3)` is invalid
  // CSS (whitespace is required around `-`), which silently drops the basis and
  // collapses the columns. Tailwind turns the `_` into a real space.
  // `flex flex-col` lets the inner column section stretch to the track's
  // shared height so every drop zone fills its full column. `max-h` caps that
  // shared height to ~the viewport: a column with many cards scrolls inside
  // itself instead of stretching the whole board to thousands of px (which also
  // pushed empty columns out of reach for drag-and-drop). The calc spaces are
  // mandatory — `calc(100dvh-12rem)` is invalid CSS; Tailwind turns `_` into a
  // space.
  // `min-w-0` is required: without it a flex item's automatic minimum is its
  // min-content width, so a card holding a long unbreakable token (e.g. a
  // handover file path) forces that one column wider than its basis — the Done
  // column rendered ~64px wider than the others. min-w-0 pins every column to
  // its basis; the card text wraps via `break-words` instead of overflowing.
  const columnWidthClass =
    "flex min-w-0 max-h-[calc(100dvh_-_12rem)] flex-col shrink-0 basis-[85%] sm:basis-[max(17.5rem,calc((100%_-_2rem)/3))]";

  // Drag is only live on the full, owner-owned, unfiltered, non-preview board.
  const canDrag = !readOnly && !isFiltered && previewLimit == null;

  const filterBar = showFilters ? (
    <BoardFilters
      filters={filters}
      onChange={(next) => {
        setFilters(next);
        setExpanded(false);
      }}
      options={filterOptions}
      resultCount={resultCount}
      totalCount={tasks.length}
    />
  ) : null;

  const showMore =
    previewing && hiddenCount > 0 ? (
      <div className="mt-4 flex justify-center">
        {showMoreHref ? (
          <Link href={showMoreHref} className="ui-button-secondary">
            {t("showMore", { count: hiddenCount })}
          </Link>
        ) : (
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="ui-button-secondary"
          >
            {t("showMore", { count: hiddenCount })}
          </button>
        )}
      </div>
    ) : null;

  if (!canDrag) {
    return (
      <div dir={getTextDirection(locale)}>
        {filterBar}
        <BoardScroll className={trackClass}>
          {orderedColumns(displayColumns, statuses).map(({ status, items }) => (
            <div key={status.id} className={columnWidthClass}>
              <StaticTaskColumn
                status={status}
                items={items}
                count={(matchedColumns[status.id] ?? items).length}
                scroll={scrollColumns}
              >
                {items.length ? (
                  items.map((task) =>
                    onSelectTask ? (
                      <button
                        key={task.id}
                        type="button"
                        onClick={() => onSelectTask(task)}
                        className="block w-full cursor-pointer rounded-md text-start transition hover:opacity-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <TaskCardSurface
                          task={task}
                          highlightTokens={tokens}
                          titleOnly={compactCards}
                        />
                      </button>
                    ) : (
                      <TaskCardSurface
                        key={task.id}
                        task={task}
                        highlightTokens={tokens}
                        titleOnly={compactCards}
                      />
                    ),
                  )
                ) : (
                  <div className="flex flex-1 items-center justify-center rounded-md border border-dashed border-border px-3 py-6 text-center text-[12px] leading-5 text-muted">
                    {t("empty")}
                  </div>
                )}
              </StaticTaskColumn>
            </div>
          ))}
        </BoardScroll>
        {showMore}
      </div>
    );
  }

  return (
    <div dir={getTextDirection(locale)}>
      {filterBar}
      <DndContext
        id="kanban-board"
        sensors={sensors}
        collisionDetection={boardCollisionDetection}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragCancel={handleDragCancel}
      >
        <BoardScroll className={trackClass}>
          {orderedColumns(columns, statuses).map(({ status, items }) => (
            <div key={status.id} className={columnWidthClass}>
              <SortableTaskColumn status={status} items={items}>
                {items.length ? (
                  items.map((task) => (
                    <SortableTaskCard
                      key={task.id}
                      hrefBase={hrefBase}
                      onOpenTask={workspaceUi?.openTask}
                      onOpenStatusUpdate={workspaceUi?.openStatusUpdate}
                      task={task}
                    />
                  ))
                ) : (
                  <div className="flex flex-1 items-center justify-center rounded-md border border-dashed border-border px-3 py-6 text-center text-[12px] leading-5 text-muted">
                    {t("dropTask")}
                  </div>
                )}
              </SortableTaskColumn>
            </div>
          ))}
        </BoardScroll>
        <DragOverlay
          dropAnimation={{
            duration: 180,
            easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          }}
        >
          {activeTask ? <TaskCardSurface task={activeTask} isDragging /> : null}
        </DragOverlay>
      </DndContext>
    </div>
  );
}

/**
 * Horizontal board scroller with the scrollbar moved to the TOP. A thin proxy
 * bar is rendered above the board and scroll-synced both ways with the real
 * track; the track hides its own (bottom) native bar. No CSS transform is used
 * on the content, so dnd-kit drag coordinates stay correct.
 */
function BoardScroll({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  const topRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const spacerRef = useRef<HTMLDivElement>(null);
  const [overflowing, setOverflowing] = useState(false);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const sync = () => {
      if (spacerRef.current) {
        spacerRef.current.style.width = `${track.scrollWidth}px`;
      }
      setOverflowing(track.scrollWidth - track.clientWidth > 1);
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(track);
    // Observe columns too: their count/width drives scrollWidth, which a track
    // border-box observer alone wouldn't catch.
    for (const child of Array.from(track.children)) observer.observe(child);
    return () => observer.disconnect();
  }, [children]);

  // Mirror scroll position both directions. A single rAF-gated flag throttles to
  // one sync per frame and swallows the reciprocal scroll event the write emits,
  // so the two bars can't chase each other by sub-pixel rounding (the stutter).
  const syncingRef = useRef(false);
  const syncFromTop = useCallback(() => {
    if (syncingRef.current) return;
    const top = topRef.current;
    const track = trackRef.current;
    if (!top || !track) return;
    syncingRef.current = true;
    track.scrollLeft = top.scrollLeft;
    requestAnimationFrame(() => {
      syncingRef.current = false;
    });
  }, []);
  const syncFromTrack = useCallback(() => {
    if (syncingRef.current) return;
    const top = topRef.current;
    const track = trackRef.current;
    if (!top || !track) return;
    syncingRef.current = true;
    top.scrollLeft = track.scrollLeft;
    requestAnimationFrame(() => {
      syncingRef.current = false;
    });
  }, []);

  return (
    <>
      <div
        ref={topRef}
        onScroll={syncFromTop}
        aria-hidden
        className={cn(
          // Fixed height seats the horizontal bar; without it the box collapses
          // to the 1px spacer and the scrollbar gets clipped.
          "board-scroll board-scroll-top mb-2 h-3 overflow-x-auto",
          !overflowing && "hidden",
        )}
      >
        <div ref={spacerRef} className="h-px" />
      </div>
      <div ref={trackRef} onScroll={syncFromTrack} className={className}>
        {children}
      </div>
    </>
  );
}

function findTaskById(tasks: BoardTask[], taskId: string | null) {
  if (!taskId) {
    return null;
  }

  return tasks.find((task) => task.id === taskId) ?? null;
}

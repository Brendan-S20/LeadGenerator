import { takedownDueAt } from "@/app/_lib/takedown/deadline";
import { WORK_OWNER_LABEL, WORK_PRIORITY_LABEL, type WorkItem, type WorkOwner, type WorkPriority } from "@/app/_lib/status/model";
import type { AttentionGroup, AttentionRow, NeedsAttentionView } from "./dashboard";

/**
 * Home's "Needs action today" (issue #169): every row of the needs-attention
 * queue as one work item in the status model's work dimension (type, owner,
 * due, priority, done), with the business it concerns and one next action.
 * Pure: the queue is what `collectDashboard` already read, and the rules
 * here only say what each category means as a task.
 *
 * Due dates come from the promises the product already makes, never from a
 * guess: a take-down is due 1 business day after it came in (the prospect
 * notice, issue #41, `takedown/deadline.ts`); a change request's row carries
 * its tier's due date (issue #63); an owner's notice of a site_photos action
 * is due 48 hours after it (INV-2); a notice already owed (pause, cancel,
 * rebuild, a stock take-down's email) was due when the write landed. A
 * review with no promised turnaround has no due date and sorts after the
 * dated rows.
 *
 * Sort order, from the issue: overdue first (the most overdue at the top),
 * then priority now, soon, later, then the nearest due date, then the
 * business name.
 */

export type ActionGroupKey = keyof Omit<NeedsAttentionView, "total">;

export interface HomeAction {
  readonly key: string;
  readonly group: ActionGroupKey;
  /** The business name, or the slug when no name is held, or what the row is about when it names no business. */
  readonly business: string;
  readonly slug: string | null;
  /** The task, in words. */
  readonly task: string;
  /** The row's own detail line. */
  readonly detail: string;
  readonly work: WorkItem;
  readonly overdue: boolean;
  /** The one next action: a link, or null when the row says what acts on it without a page. */
  readonly href: string | null;
  readonly actionLabel: string;
  /** What acts on it when there is no page: the row's own words. */
  readonly cli: string;
}

export interface HomeActionsView {
  readonly rows: readonly HomeAction[];
  /** Problems the groups report (a failed read, an alert that cannot send), in queue order. */
  readonly problems: readonly string[];
  readonly overdue: number;
}

interface GroupRule {
  readonly key: ActionGroupKey;
  readonly type: string;
  readonly owner: WorkOwner;
  readonly priority: WorkPriority;
  readonly actionLabel: string;
  /** The due instant for a row, from its `at`, or null when the product promises no turnaround. */
  readonly due: (row: AttentionRow) => string | null;
}

const HOURS = 60 * 60 * 1000;
const OWNER_NOTICE_HOURS = 48;

const atPlus = (hours: number) => (row: AttentionRow) =>
  row.at && Number.isFinite(Date.parse(row.at)) ? new Date(Date.parse(row.at) + hours * HOURS).toISOString() : null;
const asIs = (row: AttentionRow) => row.at;
const none = () => null;

/** The queue's categories as tasks, in the order ties fall back to. */
export const ACTION_RULES: readonly GroupRule[] = [
  { key: "takedownsOverdue", type: "Take-down request", owner: "operator", priority: "now", actionLabel: "Take offline", due: (row) => (row.at && Number.isFinite(Date.parse(row.at)) ? takedownDueAt(new Date(row.at)).toISOString() : null) },
  { key: "unnotified", type: "Owner notice owed", owner: "operator", priority: "now", actionLabel: "Open business", due: atPlus(OWNER_NOTICE_HOURS) },
  { key: "lifecycle", type: "Plan notice owed", owner: "operator", priority: "now", actionLabel: "Send notice", due: asIs },
  { key: "rebuiltNotices", type: "Rebuild notice owed", owner: "operator", priority: "now", actionLabel: "Re-send", due: asIs },
  { key: "ownerLedger", type: "Owner photo ledger", owner: "operator", priority: "now", actionLabel: "Open business", due: asIs },
  { key: "stockTakedown", type: "Stock take-down to finish", owner: "operator", priority: "now", actionLabel: "Open", due: asIs },
  { key: "factCorrections", type: "Owner fact report", owner: "operator", priority: "now", actionLabel: "Open business", due: none },
  { key: "changeRequestsDue", type: "Change request", owner: "operator", priority: "soon", actionLabel: "Open queue", due: asIs },
  { key: "qaFailed", type: "Generation failed", owner: "operator", priority: "soon", actionLabel: "Open business", due: none },
  { key: "noPhone", type: "No phone on file", owner: "operator", priority: "soon", actionLabel: "Add a phone", due: none },
  { key: "ownerPending", type: "Owner photo review", owner: "operator", priority: "soon", actionLabel: "Review", due: none },
  { key: "stockPending", type: "Stock photo review", owner: "operator", priority: "later", actionLabel: "Review", due: none },
];

const PRIORITY_RANK: Readonly<Record<WorkPriority, number>> = { now: 0, soon: 1, later: 2 };

function isPast(due: string | null, now: Date): boolean {
  if (due === null) return false;
  const t = Date.parse(due);
  return Number.isFinite(t) && t < now.getTime();
}

function compare(a: HomeAction, b: HomeAction): number {
  if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
  if (a.overdue && b.overdue) return (a.work.due ?? "").localeCompare(b.work.due ?? "");
  const p = PRIORITY_RANK[a.work.priority] - PRIORITY_RANK[b.work.priority];
  if (p !== 0) return p;
  if (a.work.due !== b.work.due) {
    if (a.work.due === null) return 1;
    if (b.work.due === null) return -1;
    return a.work.due.localeCompare(b.work.due);
  }
  return a.business.localeCompare(b.business);
}

/**
 * The queue as a sorted action list. `names` maps a slug to its business
 * name where one is held; a row with no slug (a stock photo) is named by
 * its own words.
 */
export function homeActions(view: NeedsAttentionView, now: Date, names: ReadonlyMap<string, string> = new Map()): HomeActionsView {
  const rows: HomeAction[] = [];
  const problems: string[] = [];
  for (const rule of ACTION_RULES) {
    const group: AttentionGroup | undefined = view[rule.key];
    if (!group || !group.modeled) continue;
    if (group.problem) problems.push(group.problem);
    group.rows.forEach((row, i) => {
      const due = rule.due(row);
      const overdue = isPast(due, now);
      rows.push({
        key: `${rule.key}-${i}`,
        group: rule.key,
        business: row.slug ? (names.get(row.slug) ?? row.primary) : row.primary,
        slug: row.slug,
        task: rule.type,
        detail: row.secondary,
        work: { type: rule.type, owner: rule.owner, due, priority: overdue ? "now" : rule.priority, done: false },
        overdue,
        href: row.href,
        actionLabel: row.hrefLabel && row.hrefLabel !== "open" ? capitalize(row.hrefLabel) : rule.actionLabel,
        cli: row.cli,
      });
    });
  }
  rows.sort(compare);
  return { rows, problems, overdue: rows.filter((r) => r.overdue).length };
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** "Today 14:00", "Tue Nov 3", "no due date"; "late" is drawn by the row, not said here. */
export function dueWords(due: string | null, now: Date): string {
  if (due === null) return "No due date";
  const t = Date.parse(due);
  if (!Number.isFinite(t)) return due;
  const d = new Date(t);
  const sameDay = d.toISOString().slice(0, 10) === now.toISOString().slice(0, 10);
  const hm = d.toISOString().slice(11, 16);
  if (sameDay) return `Today ${hm} UTC`;
  const day = d.toISOString().slice(0, 10);
  return `${day} ${hm} UTC`;
}

export function ownerWords(owner: WorkOwner): string {
  return WORK_OWNER_LABEL[owner];
}

export function priorityWords(priority: WorkPriority): string {
  return WORK_PRIORITY_LABEL[priority];
}

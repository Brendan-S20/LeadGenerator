import { takedownDueAt, takedownUrgency } from "@/app/_lib/takedown/deadline";
import { WORK_OWNER_LABEL, WORK_PRIORITY_LABEL, type CustomerStage, type WorkOwner, type WorkPriority } from "@/app/_lib/status/model";
import type { TakedownRequestRow } from "@/lib/providers/db";
import type { FactEditRow } from "@/lib/providers/db/types";
import type { OpsChangeRequestRow, OpsDoneChangeRequestRow } from "./change-requests";
import type { NeedsAttentionView } from "./dashboard";
import { FIELD_LABELS } from "./fact-edit";
import type { FactEditField } from "@/lib/providers/db/fact-edits";
import { homeActions, type ActionGroupKey } from "./home-actions";

/**
 * The Work queue (issue #171, phase 4 of #167): every task an operator or a
 * business owes, in one list, with the columns the issue names (business,
 * task, priority, due, assignee, status) and each task's history. Pure: the
 * page does the reads and hands them here, so a test pins every rule.
 *
 * Sources, all reads that already exist; nothing here adds a store or a
 * column, so no migration:
 *
 *   - take-down requests, open and resolved (`listOpsTakedowns`, issue #98,
 *     #41). History: received, due, and how and when it closed.
 *   - change requests, open with due dates and the fact edits naming them,
 *     and the recent done ones with the edit that closed each (issue #63,
 *     #99). History: received, in progress, each edit, done.
 *   - Home's needs-attention groups (issue #169), mapped by the same rules
 *     as Home (`homeActions`): owed notices (owner photo notices, plan
 *     notices, rebuild notices, a stock take-down's notice), owner fact
 *     reports, failed generations, a missing phone, and photo reviews. The
 *     change request and take-down groups are left out here because the
 *     full lists above already carry those tasks.
 *   - businesses waiting on their owner to confirm facts and review pages
 *     (stage "Awaiting business review", issue #168). Those are the tasks
 *     whose assignee is the business.
 *
 * Pinned to the top, with a badge of their own and in this order: open
 * take-down requests, then late plan obligations. A plan obligation is a
 * promise a plan makes to its owner with a date on it: a change request's
 * turnaround for its tier, and a pause, cancel or rebuild notice owed under
 * the plan. It is late when that date has passed. Everything else sorts as
 * Home sorts: overdue first, then priority, then the nearest due date.
 */

export type WorkFilter = "open" | "today" | "overdue" | "awaiting" | "completed";

export const WORK_FILTERS: readonly { readonly id: WorkFilter; readonly label: string }[] = [
  { id: "open", label: "All open" },
  { id: "today", label: "Today" },
  { id: "overdue", label: "Overdue" },
  { id: "awaiting", label: "Awaiting customer" },
  { id: "completed", label: "Completed" },
];

export function parseWorkFilter(value: unknown): WorkFilter {
  const v = Array.isArray(value) ? value[0] : value;
  return WORK_FILTERS.some((f) => f.id === v) ? (v as WorkFilter) : "open";
}

/** Why a task sits at the top. Null for every other task. */
export type WorkPin = "takedown" | "late_plan";

export const WORK_PIN_LABEL: Readonly<Record<WorkPin, string>> = {
  takedown: "Take-down",
  late_plan: "Late plan obligation",
};

export type WorkSource = "takedown" | "change_request" | "attention" | "awaiting_business";

export interface WorkHistoryEntry {
  /** ISO instant, or null when the record holds no time for the step. */
  readonly at: string | null;
  readonly text: string;
}

/** A change request's status form, drawn only for a write-capable operator (`/ops/change-requests/act`). */
export interface ChangeRequestControls {
  readonly slug: string;
  readonly id: string;
  readonly status: "received" | "in_progress";
  /** The newest fact edit naming the request, which Mark done records. */
  readonly editId: string | null;
}

export interface WorkTask {
  readonly key: string;
  readonly source: WorkSource;
  readonly business: string;
  readonly slug: string | null;
  readonly task: string;
  readonly detail: string;
  readonly priority: WorkPriority;
  readonly due: string | null;
  readonly owner: WorkOwner;
  /** The status in words: "Open", "In progress", "Overdue", "Taken offline", "Done". */
  readonly status: string;
  readonly done: boolean;
  readonly overdue: boolean;
  readonly pin: WorkPin | null;
  /** Oldest first. Never empty: every task has at least the step that opened it. */
  readonly history: readonly WorkHistoryEntry[];
  readonly href: string | null;
  readonly actionLabel: string;
  /** What acts on it when there is no page. */
  readonly cli: string | null;
  readonly changeRequest: ChangeRequestControls | null;
}

export interface WorkQueueInput {
  readonly now: Date;
  /** Every take-down request, or null when the read failed. */
  readonly takedowns: readonly TakedownRequestRow[] | null;
  /** Open change requests, or null when the read failed. */
  readonly openChangeRequests: readonly OpsChangeRequestRow[] | null;
  /** Recently done change requests, or null when the read failed. */
  readonly doneChangeRequests: readonly OpsDoneChangeRequestRow[] | null;
  readonly needsAttention: NeedsAttentionView;
  /** Slug to business name. */
  readonly names: ReadonlyMap<string, string>;
  /** Slug to customer stage, for the businesses awaiting their owner. */
  readonly stages: ReadonlyMap<string, CustomerStage | null>;
}

export interface WorkQueueView {
  readonly tasks: readonly WorkTask[];
  /** Reads that failed or gaps the operator must see, never shown as an empty list. */
  readonly problems: readonly string[];
  readonly counts: Readonly<Record<WorkFilter, number>>;
}

/** Groups the take-down and change request lists already cover. */
const COVERED: ReadonlySet<ActionGroupKey> = new Set(["takedownsOverdue", "changeRequestsDue"]);

/** Needs-attention groups that are notices owed under a plan: late plan obligations once overdue. */
const PLAN_NOTICE_GROUPS: ReadonlySet<ActionGroupKey> = new Set(["lifecycle", "rebuiltNotices"]);

/** Stock photos are reviewed in Media; one task per subject instead of one per photo. */
const STOCK_GROUP: ActionGroupKey = "stockPending";

const PRIORITY_RANK: Readonly<Record<WorkPriority, number>> = { now: 0, soon: 1, later: 2 };
const PIN_RANK: Readonly<Record<WorkPin, number>> = { takedown: 0, late_plan: 1 };

const RELATIONSHIP_WORDS: Readonly<Record<TakedownRequestRow["relationship"], string>> = {
  owner: "the owner",
  staff: "someone who works there",
  other: "someone else",
};

const day = (iso: string) => iso.slice(0, 10);

function isPast(iso: string | null, now: Date): boolean {
  if (iso === null) return false;
  const t = Date.parse(iso);
  return Number.isFinite(t) && t < now.getTime();
}

function nameOf(slug: string | null, fallback: string, names: ReadonlyMap<string, string>): string {
  return slug ? (names.get(slug) ?? fallback) : fallback;
}

function takedownTask(r: TakedownRequestRow, now: Date, names: ReadonlyMap<string, string>): WorkTask {
  const due = takedownDueAt(new Date(r.receivedAt)).toISOString();
  const urgency = takedownUrgency(r, now);
  const done = r.resolvedAt !== null;
  const history: WorkHistoryEntry[] = [
    { at: r.receivedAt, text: `Received from ${RELATIONSHIP_WORDS[r.relationship]} (${r.requesterName}) through the outreach site's take-down link.` },
    { at: due, text: "Due: the notice promises removal within 1 business day." },
  ];
  if (r.resolvedAt !== null) {
    history.push({ at: r.resolvedAt, text: r.resolution === "taken_offline" ? "Closed: the site was taken offline." : "Closed: declined." });
  }
  return {
    key: `takedown-${r.id}`,
    source: "takedown",
    business: nameOf(r.slug, r.slug, names),
    slug: r.slug,
    task: "Take-down request",
    detail: r.message ? `"${r.message}"` : `From ${r.requesterName}, ${r.requesterEmail}`,
    priority: done ? "later" : "now",
    due: done ? null : due,
    owner: "operator",
    status: done ? (r.resolution === "taken_offline" ? "Taken offline" : "Declined") : urgency === "overdue" ? "Overdue" : "Open",
    done,
    overdue: !done && urgency === "overdue",
    pin: done ? null : "takedown",
    history,
    href: done ? null : `/ops/prospects/${r.slug}`,
    actionLabel: "Open business to take offline",
    cli: done ? null : "Take offline with the business's request as the reason, on the business page",
    changeRequest: null,
  };
}

function editText(edit: FactEditRow): string {
  return `Fact edit by ${edit.operatorName}: ${edit.fields.map((f) => FIELD_LABELS[f as FactEditField] ?? f).join(", ")}.`;
}

function changeRequestTask(row: OpsChangeRequestRow, now: Date, names: ReadonlyMap<string, string>): WorkTask {
  const { request, tier, dueAt, urgency, edits } = row;
  const late = urgency === "late";
  const history: WorkHistoryEntry[] = [{ at: request.requestedAt, text: `Received from the owner, page ${request.pagePath}.` }];
  if (request.status === "in_progress") history.push({ at: request.statusChangedAt, text: "Marked in progress." });
  for (const edit of [...edits].reverse()) history.push({ at: edit.createdAt, text: editText(edit) });
  history.push({ at: dueAt, text: `Due: ${tierWord(tier)} plan turnaround, counted in business days.` });
  return {
    key: `change-${request.id}`,
    source: "change_request",
    business: nameOf(request.slug, request.slug, names),
    slug: request.slug,
    task: "Change request",
    detail: request.detail ? `${request.summary}. ${request.detail}` : request.summary,
    priority: late ? "now" : urgency === "due_soon" ? "soon" : "later",
    due: dueAt,
    owner: "operator",
    status: late ? "Late" : request.status === "in_progress" ? "In progress" : "Open",
    done: false,
    overdue: late || isPast(dueAt, now),
    pin: late ? "late_plan" : null,
    history,
    href: `/ops/prospects/${request.slug}?cr=${request.id}#facts`,
    actionLabel: "Edit facts for this request",
    cli: null,
    changeRequest: {
      slug: request.slug,
      id: request.id,
      status: request.status === "in_progress" ? "in_progress" : "received",
      editId: edits[0]?.id ?? null,
    },
  };
}

function doneChangeRequestTask(row: OpsDoneChangeRequestRow, names: ReadonlyMap<string, string>): WorkTask {
  const { request, closedBy } = row;
  const history: WorkHistoryEntry[] = [{ at: request.requestedAt, text: `Received from the owner, page ${request.pagePath}.` }];
  if (closedBy) history.push({ at: closedBy.createdAt, text: editText(closedBy) });
  history.push({ at: request.statusChangedAt, text: closedBy ? "Marked done with that edit." : "Marked done. No fact edit recorded." });
  return {
    key: `change-done-${request.id}`,
    source: "change_request",
    business: nameOf(request.slug, request.slug, names),
    slug: request.slug,
    task: "Change request",
    detail: request.summary,
    priority: "later",
    due: null,
    owner: "operator",
    status: "Done",
    done: true,
    overdue: false,
    pin: null,
    history,
    href: `/ops/prospects/${request.slug}`,
    actionLabel: "Open business",
    cli: null,
    changeRequest: null,
  };
}

function tierWord(tier: string): string {
  return tier.charAt(0).toUpperCase() + tier.slice(1);
}

function attentionTasks(view: NeedsAttentionView, now: Date, names: ReadonlyMap<string, string>): { tasks: WorkTask[]; problems: string[] } {
  const actions = homeActions(view, now, names);
  const tasks: WorkTask[] = [];
  const stockBySubject = new Map<string, { count: number; detail: string; href: string | null }>();
  for (const row of actions.rows) {
    if (COVERED.has(row.group)) continue;
    if (row.group === STOCK_GROUP) {
      const hit = stockBySubject.get(row.business);
      stockBySubject.set(row.business, { count: (hit?.count ?? 0) + 1, detail: row.detail, href: row.href });
      continue;
    }
    const late = PLAN_NOTICE_GROUPS.has(row.group) && row.overdue;
    const raisedAt = rowAt(view, row.group, row.key);
    const history: WorkHistoryEntry[] = [{ at: raisedAt, text: `${row.task}: ${row.detail}` }];
    if (row.work.due !== null && row.work.due !== raisedAt) history.push({ at: row.work.due, text: "Due." });
    history.push({ at: null, text: "Open. It leaves this list when the record shows it done." });
    tasks.push({
      key: `attention-${row.key}`,
      source: "attention",
      business: row.business,
      slug: row.slug,
      task: row.task,
      detail: row.detail,
      priority: row.work.priority,
      due: row.work.due,
      owner: row.work.owner,
      status: row.overdue ? "Overdue" : "Open",
      done: false,
      overdue: row.overdue,
      pin: late ? "late_plan" : null,
      history,
      href: row.href,
      actionLabel: row.actionLabel,
      cli: row.href ? null : row.cli,
      changeRequest: null,
    });
  }
  for (const [subject, s] of stockBySubject) {
    tasks.push({
      key: `stock-${subject}`,
      source: "attention",
      business: "Stock library",
      slug: null,
      task: "Stock photo review",
      detail: `${s.count} pending for ${subject}. ${capitalize(s.detail)}`,
      priority: "later",
      due: null,
      owner: "operator",
      status: "Open",
      done: false,
      overdue: false,
      pin: null,
      history: [
        { at: null, text: `Fetched from Pexels by operator search; ${s.count} waiting for review.` },
        { at: null, text: "Open. Each photo leaves this list when it is approved or rejected in Media." },
      ],
      href: "/ops/media?status=pending",
      actionLabel: "Review in Media",
      cli: null,
      changeRequest: null,
    });
  }
  return { tasks, problems: [...actions.problems] };
}

/** The `at` of the queue row a Home action came from (its key is `<group>-<index>`). */
function rowAt(view: NeedsAttentionView, group: ActionGroupKey, key: string): string | null {
  const index = Number(key.slice(group.length + 1));
  return view[group]?.rows[index]?.at ?? null;
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function awaitingTasks(stages: ReadonlyMap<string, CustomerStage | null>, names: ReadonlyMap<string, string>): WorkTask[] {
  const out: WorkTask[] = [];
  for (const [slug, stage] of stages) {
    if (stage !== "awaiting_business_review") continue;
    out.push({
      key: `awaiting-${slug}`,
      source: "awaiting_business",
      business: nameOf(slug, slug, names),
      slug,
      task: "Fact and page review",
      detail: "The business has claimed its site and has not yet confirmed its facts and reviewed its pages.",
      priority: "later",
      due: null,
      owner: "business",
      status: "Waiting on the business",
      done: false,
      overdue: false,
      pin: null,
      history: [
        { at: null, text: "Claimed by the owner." },
        { at: null, text: "Waiting on the owner to confirm facts and review pages. Nothing is sent from here." },
      ],
      href: `/ops/prospects/${slug}`,
      actionLabel: "Open business",
      cli: null,
      changeRequest: null,
    });
  }
  return out;
}

export function compareTasks(a: WorkTask, b: WorkTask): number {
  if (a.done !== b.done) return a.done ? 1 : -1;
  if (a.pin !== b.pin) {
    if (a.pin === null) return 1;
    if (b.pin === null) return -1;
    return PIN_RANK[a.pin] - PIN_RANK[b.pin];
  }
  if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
  const p = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
  if (p !== 0) return p;
  if (a.due !== b.due) {
    if (a.due === null) return 1;
    if (b.due === null) return -1;
    return a.due.localeCompare(b.due);
  }
  return a.business.localeCompare(b.business);
}

/** The end of the operator's day, in UTC, as every due time on these pages is shown. */
function endOfDayUtc(now: Date): number {
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
}

export function matchesFilter(task: WorkTask, filter: WorkFilter, now: Date): boolean {
  switch (filter) {
    case "completed":
      return task.done;
    case "open":
      return !task.done;
    case "overdue":
      return !task.done && task.overdue;
    case "awaiting":
      return !task.done && task.owner === "business";
    case "today": {
      if (task.done || task.owner === "business") return false;
      if (task.overdue || task.pin !== null || task.priority === "now") return true;
      const t = task.due === null ? Number.NaN : Date.parse(task.due);
      return Number.isFinite(t) && t < endOfDayUtc(now);
    }
  }
}

export function workQueue(input: WorkQueueInput): WorkQueueView {
  const { now, names } = input;
  const problems: string[] = [];
  const tasks: WorkTask[] = [];

  if (input.takedowns === null) problems.push("The take-down queue could not be read, so take-down requests cannot be listed.");
  else tasks.push(...input.takedowns.map((r) => takedownTask(r, now, names)));

  if (input.openChangeRequests === null) problems.push("The open change requests could not be read.");
  else tasks.push(...input.openChangeRequests.map((r) => changeRequestTask(r, now, names)));

  if (input.doneChangeRequests === null) problems.push("The done change requests could not be read, so Completed may be short.");
  else tasks.push(...input.doneChangeRequests.map((r) => doneChangeRequestTask(r, names)));

  const attention = attentionTasks(input.needsAttention, now, names);
  tasks.push(...attention.tasks);
  problems.push(...attention.problems);

  tasks.push(...awaitingTasks(input.stages, names));

  tasks.sort(compareTasks);
  const counts = Object.fromEntries(WORK_FILTERS.map((f) => [f.id, tasks.filter((t) => matchesFilter(t, f.id, now)).length])) as Record<
    WorkFilter,
    number
  >;
  return { tasks, problems, counts };
}

export function assigneeWords(owner: WorkOwner): string {
  return WORK_OWNER_LABEL[owner];
}

export function priorityWords(priority: WorkPriority): string {
  return WORK_PRIORITY_LABEL[priority];
}

import { takedownDueAt, takedownUrgency } from "@/app/_lib/takedown/deadline";
import { WORK_OWNER_LABEL, WORK_PRIORITY_LABEL, type CustomerStage, type WorkOwner, type WorkPriority } from "@/app/_lib/status/model";
import type { SitePhotoHoldRow, TakedownRequestRow, TakedownScope } from "@/lib/providers/db";
import type { FactEditRow } from "@/lib/providers/db/types";
import type { OpsChangeRequestRow, OpsDoneChangeRequestRow } from "./change-requests";
import type { NeedsAttentionView } from "./dashboard";
import { FIELD_LABELS } from "./fact-edit";
import type { FactEditField } from "@/lib/providers/db/fact-edits";
import { homeActions, type ActionGroupKey } from "./home-actions";
import { endOfEtDay } from "./et-time";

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

/**
 * Issue #257: a take-down request's controls, drawn only for a write-capable
 * operator. Restore and Decline post to the allowlisted
 * `/ops/publishing/act`; Remove for good is a link to the existing withdraw
 * confirm (owner photo or stock library), which closes the hold itself.
 */
export interface TakedownControls {
  readonly slug: string;
  readonly requestId: string;
  readonly scope: TakedownScope;
  readonly mediaId: string | null;
  readonly holdOpen: boolean;
  /** The withdraw confirm for this photo, or null when its kind is unknown. */
  readonly removeHref: string | null;
}

/** Where a held photo's media id lives, for Remove for good. */
export type MediaKind = { readonly kind: "owner" } | { readonly kind: "stock"; readonly stockPhotoId: string };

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
  /** Issue #257. Absent on every task but an open take-down request. */
  readonly takedown?: TakedownControls | null;
  /** Issue #257: the back office's view of the named photo (the real bytes), or absent. */
  readonly thumb?: string | null;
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
  /** Issue #257: every photo hold, or null when the read failed (or 0067 is not applied). Omitted, none. */
  readonly holds?: readonly SitePhotoHoldRow[] | null;
  /** Issue #257: media id to where it lives, for Remove for good. Omitted, none known. */
  readonly mediaKinds?: ReadonlyMap<string, MediaKind>;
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

/** Issue #257: what the request asks to come down, in the operator's words. */
export const SCOPE_WORDS: Readonly<Record<TakedownScope, string>> = {
  site: "the whole site",
  photo: "a photo",
  text: "a line on the site",
};

function removeHrefOf(slug: string, mediaId: string, kinds: ReadonlyMap<string, MediaKind>): string | null {
  const kind = kinds.get(mediaId);
  if (!kind) return null;
  return kind.kind === "owner"
    ? `/ops/uploads/confirm?action=withdraw&slug=${slug}&id=${mediaId}`
    : `/ops/stock/confirm?action=withdraw&id=${kind.stockPhotoId}`;
}

function takedownTask(r: TakedownRequestRow, now: Date, names: ReadonlyMap<string, string>, holds: readonly SitePhotoHoldRow[], kinds: ReadonlyMap<string, MediaKind>): WorkTask {
  const due = takedownDueAt(new Date(r.receivedAt)).toISOString();
  const urgency = takedownUrgency(r, now);
  const done = r.resolvedAt !== null;
  const mine = holds.filter((h) => h.slug === r.slug && r.mediaId !== null && h.mediaId === r.mediaId && (h.requestId === r.id || h.requestId === null));
  const open = mine.find((h) => h.releasedAt === null) ?? null;
  const restored = mine.some((h) => h.outcome === "restored");
  const history: WorkHistoryEntry[] = [
    { at: r.receivedAt, text: `Received from ${RELATIONSHIP_WORDS[r.relationship]} (${r.requesterName}) through the outreach site's take-down link, about ${SCOPE_WORDS[r.scope]}.` },
    ...mine.map((h) => ({ at: h.heldAt, text: h.requestId === null ? "Photo held by ops: the placeholder shows on the site." : "Photo held: the placeholder shows on the site." })),
    { at: due, text: "Due: the notice promises removal within 1 business day." },
  ];
  if (r.resolvedAt !== null) {
    const closedText =
      r.resolution === "taken_offline"
        ? "Closed: the site was taken offline."
        : r.resolution === "photo_removed"
          ? "Closed: the photo was removed."
          : r.resolution === "text_fixed"
            ? "Closed: the line was fixed."
            : r.scope === "photo" && restored
              ? "Closed: the photo was put back."
              : "Closed: declined.";
    history.push({ at: r.resolvedAt, text: closedText });
  }
  const doneStatus =
    r.resolution === "taken_offline"
      ? "Taken offline"
      : r.resolution === "photo_removed"
        ? "Photo removed"
        : r.resolution === "text_fixed"
          ? "Fixed"
          : r.scope === "photo" && restored
            ? "Photo put back"
            : "Declined";
  const target = r.target ? `"${r.target}"` : null;
  const held = open !== null ? " (photo held)" : r.scope === "photo" && r.mediaId === null && !done ? " (no photo on the site matched)" : "";
  const from = r.message ? `"${r.message}"` : `From ${r.requesterName}, ${r.requesterEmail}`;
  const isSite = r.scope === "site";
  return {
    key: `takedown-${r.id}`,
    source: "takedown",
    business: nameOf(r.slug, r.slug, names),
    slug: r.slug,
    task: isSite ? "Take-down request" : `Take-down request: ${SCOPE_WORDS[r.scope]}${held}`,
    detail: target ? `${target}. ${from}` : from,
    priority: done ? "later" : "now",
    due: done ? null : due,
    owner: "operator",
    status: done ? doneStatus : urgency === "overdue" ? "Overdue" : "Open",
    done,
    overdue: !done && urgency === "overdue",
    pin: done ? null : "takedown",
    history,
    href: done || !isSite ? null : `/ops/prospects/${r.slug}`,
    actionLabel: "Open business to take offline",
    cli: done ? null : isSite ? "Take offline with the business's request as the reason, on the business page" : r.scope === "text" ? "Fix the line in the facts, then Decline" : "Remove for good or Restore",
    changeRequest: null,
    takedown: done
      ? null
      : {
          slug: r.slug,
          requestId: r.id,
          scope: r.scope,
          mediaId: r.mediaId,
          holdOpen: open !== null,
          removeHref: r.mediaId === null ? null : removeHrefOf(r.slug, r.mediaId, kinds),
        },
    thumb: r.mediaId === null ? null : `/ops/prospects/${r.slug}/site-media/${r.mediaId}/640.webp`,
  };
}

/** Issue #257, compliance condition C1: an open manual hold, due 1 business day after it was placed, with Restore and Remove for good. */
function manualHoldTask(h: SitePhotoHoldRow, now: Date, names: ReadonlyMap<string, string>, kinds: ReadonlyMap<string, MediaKind>): WorkTask {
  const due = takedownDueAt(new Date(h.heldAt)).toISOString();
  const overdue = takedownUrgency({ receivedAt: h.heldAt, resolvedAt: null }, now) === "overdue";
  return {
    key: `hold-${h.id}`,
    source: "takedown",
    business: nameOf(h.slug, h.slug, names),
    slug: h.slug,
    task: "Photo held by ops (photo held)",
    detail: `Held by ${h.heldBy}. The reason is in the ops audit row.`,
    priority: "now",
    due,
    owner: "operator",
    status: overdue ? "Overdue" : "Open",
    done: false,
    overdue,
    pin: "takedown",
    history: [
      { at: h.heldAt, text: "Photo held by ops: the placeholder shows on the site." },
      { at: due, text: "Due: remove it for good or restore it within 1 business day." },
    ],
    href: null,
    actionLabel: "Open business",
    cli: "Remove for good or Restore",
    changeRequest: null,
    takedown: { slug: h.slug, requestId: "", scope: "photo", mediaId: h.mediaId, holdOpen: true, removeHref: removeHrefOf(h.slug, h.mediaId, kinds) },
    thumb: `/ops/prospects/${h.slug}/site-media/${h.mediaId}/640.webp`,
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
      return Number.isFinite(t) && t < endOfEtDay(now);
    }
  }
}

export function workQueue(input: WorkQueueInput): WorkQueueView {
  const { now, names } = input;
  const problems: string[] = [];
  const tasks: WorkTask[] = [];

  if (input.takedowns === null) problems.push("The take-down queue could not be read, so take-down requests cannot be listed.");
  else tasks.push(...input.takedowns.map((r) => takedownTask(r, now, names, input.holds ?? [], input.mediaKinds ?? new Map())));
  // Compliance condition C1 (#257): a manual hold (ops held it, no request) is a task of its own, with the same deadline.
  if (input.takedowns !== null) tasks.push(...(input.holds ?? []).filter((h) => h.requestId === null && h.releasedAt === null).map((h) => manualHoldTask(h, now, names, input.mediaKinds ?? new Map())));
  if (input.holds === null) problems.push("The photo holds could not be read (0067 not applied, or a read failed), so hold state is not shown.");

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

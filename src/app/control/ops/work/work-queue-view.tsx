import { OPS_ZONE, etDueWords } from "@/app/_lib/ops/et-time";
import {
  assigneeWords,
  matchesFilter,
  priorityWords,
  WORK_FILTERS,
  WORK_PIN_LABEL,
  type WorkFilter,
  type WorkQueueView,
  type WorkTask,
} from "@/app/_lib/ops/work-queue";
import { Badge, EmptyState, PageHead } from "@/app/control/ops/_components/page-head";
import { AccessNote, type AccessSession } from "@/app/control/ops/_components/access-note";
import type { NavFlags } from "@/app/control/ops/_components/ops-nav";

/**
 * The Work queue's markup (issue #171). Pure and synchronous, so a test
 * renders it with `renderToStaticMarkup` and the page only reads.
 *
 * Filters are plain GET links (`?filter=`), never a form: the INV-28 clause 5
 * scan allows a form only to a named write route. The forms here are the
 * change request's existing status form to `/ops/change-requests/act`, and
 * (issue #257) a take-down request's Restore and Decline to the
 * allowlisted `/ops/publishing/act`, all drawn only for a write-capable
 * operator. Remove for good is a link to the existing withdraw confirm.
 *
 * At 1280 each task is one grid row under a header; at 860 and under it
 * stacks, its labels shown, the action beside the business name, so nothing
 * scrolls sideways at 390. The history sits under each task, collapsed.
 */

export const WORK_CSS = `
.work-filters{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 16px;padding:0;list-style:none}
.work-filters a{display:inline-flex;align-items:center;gap:8px;min-height:40px;padding:0 14px;border:1px solid var(--np-edge);
  border-radius:var(--np-radius-pill);font-size:14px;font-weight:700;text-decoration:none;color:var(--np-ink);background:var(--np-surface)}
.work-filters a:hover{background:var(--np-accent-tint)}
.work-filters a[aria-current="page"]{background:var(--np-ink);border-color:var(--np-ink);color:var(--np-surface)}
.work-filters .work-n{font-variant-numeric:tabular-nums;font-weight:800}
.work-list{margin:0;padding:0;list-style:none;border:1px solid var(--np-line);border-radius:var(--np-radius-m);background:var(--np-surface);overflow:hidden}
.work-row,.work-headrow{display:grid;grid-template-columns:minmax(150px,1.1fr) minmax(0,2.2fr) 80px 150px 110px 120px 190px;gap:6px 14px;
  align-items:start;padding:12px 14px;font-size:13px;line-height:1.45}
.work-headrow{background:var(--np-surface-alt);font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--np-ink-muted);
  border-bottom:1px solid var(--np-line)}
.work-item{border-bottom:1px solid var(--np-line)}
.work-item:last-child{border-bottom:none}
.work-item.pin-takedown{box-shadow:inset 5px 0 0 var(--np-danger);background:#fbf3f1}
.work-item.pin-late_plan{box-shadow:inset 5px 0 0 var(--np-danger)}
.work-item.overdue{box-shadow:inset 5px 0 0 var(--np-danger)}
.work-item.done{color:var(--np-ink-muted)}
.work-business{font-weight:800;overflow-wrap:anywhere}
.work-business a{text-decoration:none}
.work-business a:hover{text-decoration:underline}
.work-task{min-width:0}
.work-task strong{display:inline}
.work-task .work-pin{margin:0 0 4px}
.work-detail{display:block;color:var(--np-ink-muted);font-size:12px;margin-top:2px;overflow-wrap:anywhere}
.work-due{font-variant-numeric:tabular-nums}
.work-due.late{color:var(--np-danger);font-weight:700}
.work-act{display:flex;flex-direction:column;align-items:flex-start;gap:6px}
.work-act form{margin:0}
.work-act button{min-height:34px;padding:0 12px;border:1.5px solid var(--np-edge);border-radius:var(--np-radius-s);background:var(--np-surface);
  font:inherit;font-size:13px;font-weight:700;cursor:pointer;color:var(--np-ink)}
.work-act button.done{background:var(--np-ink);border-color:var(--np-ink);color:var(--np-surface)}
.work-act .ops-btn{white-space:normal;text-align:left}
.work-cli{font-size:12px;color:var(--np-ink-muted)}
.work-thumb{display:block;margin-top:6px;width:120px;height:80px;object-fit:cover;border-radius:var(--np-radius-s);border:1px solid var(--np-line)}
.work-history{margin:0 14px 12px;font-size:13px}
.work-history>summary{cursor:pointer;font-weight:700;min-height:32px;display:inline-flex;align-items:center}
.work-history ol{margin:6px 0 0;padding:0 0 0 2px;list-style:none;border-left:2px solid var(--np-line)}
.work-history li{position:relative;padding:4px 0 4px 14px;line-height:1.45}
.work-history li::before{content:"";position:absolute;left:-6px;top:10px;width:10px;height:10px;border-radius:50%;background:var(--np-surface);border:2px solid var(--np-edge)}
.work-history time{display:inline-block;min-width:13ch;font-variant-numeric:tabular-nums;color:var(--np-ink-muted);font-weight:700}
.work-label{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
@media (max-width:860px){
  .work-headrow{display:none}
  .work-row{grid-template-columns:minmax(0,1fr);gap:8px}
  .work-meta{display:flex;flex-wrap:wrap;gap:6px 16px}
  .work-label{position:static;width:auto;height:auto;overflow:visible;clip:auto;color:var(--np-ink-muted);font-weight:600}
  .work-act{flex-direction:row;flex-wrap:wrap}
}
@media (min-width:861px){.work-meta{display:contents}}
`;

const FMT = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: OPS_ZONE });

function when(at: string | null): string {
  if (at === null) return "No time recorded";
  const t = Date.parse(at);
  return Number.isFinite(t) ? FMT.format(new Date(t)) : at;
}

const EMPTY: Readonly<Record<WorkFilter, { title: string; next: string }>> = {
  open: { title: "No open tasks.", next: "New work lands here: take-down requests, change requests, reviews, and notices owed to a business." },
  today: { title: "Nothing is due today.", next: "Check All open for tasks with later due dates, or Awaiting customer for what a business owes." },
  overdue: { title: "Nothing is overdue.", next: "Every open task is inside its due date." },
  awaiting: { title: "No business owes a review.", next: "A business that has claimed its site and not yet confirmed its facts shows here." },
  completed: { title: "No completed tasks yet.", next: "Resolved take-downs and done change requests show here with their history." },
};

export interface WorkQueuePageProps {
  readonly view: WorkQueueView;
  readonly filter: WorkFilter;
  readonly now: Date;
  readonly write: AccessSession | null;
  /** The CSRF token for the change request form, or null for a read-only session. */
  readonly csrf: string | null;
  readonly auditNote?: string | null;
  readonly flags?: NavFlags;
}

export function WorkQueueView({ view, filter, now, write, csrf, auditNote = null, flags }: WorkQueuePageProps) {
  const shown = view.tasks.filter((t) => matchesFilter(t, filter, now));
  const pinned = view.tasks.filter((t) => !t.done && t.pin !== null).length;
  return (
    <main>
      <style>{WORK_CSS}</style>
      <PageHead
        current="/ops/work"
        title="Work queue"
        purpose="Every task in one list: take-downs and late plan obligations first, then by due date. Open a task's history to see what has happened so far."
        aside={<AccessNote write={write} pageHasActions={true} />}
        flags={flags}
      />

      {auditNote ? (
        <ul className="ops-problems">
          <li role="alert">{auditNote}</li>
        </ul>
      ) : null}

      <nav aria-label="Filter tasks">
        <ul className="work-filters">
          {WORK_FILTERS.map((f) => (
            <li key={f.id}>
              <a href={f.id === "open" ? "/ops/work" : `/ops/work?filter=${f.id}`} aria-current={f.id === filter ? "page" : undefined}>
                {f.label} <span className="work-n">{view.counts[f.id]}</span>
              </a>
            </li>
          ))}
        </ul>
      </nav>

      {view.problems.length > 0 ? (
        <ul className="ops-problems">
          {view.problems.map((p, i) => (
            <li key={`problem-${i}`} role="alert">
              {p}
            </li>
          ))}
        </ul>
      ) : null}

      {pinned > 0 && filter !== "completed" && filter !== "awaiting" ? (
        <p className="ops-note">
          {pinned} pinned to the top: take-down requests are due within 1 business day; a late plan obligation is a date a plan promised the owner
          that has passed.
        </p>
      ) : null}

      {shown.length === 0 ? (
        <EmptyState title={EMPTY[filter].title} next={EMPTY[filter].next} />
      ) : (
        <div className="work-list" role="region" aria-label="Tasks">
          <div className="work-headrow" aria-hidden="true">
            <span>Business</span>
            <span>Task</span>
            <span>Priority</span>
            <span>Due</span>
            <span>Assignee</span>
            <span>Status</span>
            <span>Action</span>
          </div>
          <ol style={{ margin: 0, padding: 0, listStyle: "none" }}>
            {shown.map((task) => (
              <TaskRow key={task.key} task={task} now={now} write={write !== null} csrf={csrf} />
            ))}
          </ol>
        </div>
      )}
    </main>
  );
}

function TaskRow({ task, now, write, csrf }: { task: WorkTask; now: Date; write: boolean; csrf: string | null }) {
  const cls = ["work-item", task.pin ? `pin-${task.pin}` : task.overdue ? "overdue" : "", task.done ? "done" : ""].filter(Boolean).join(" ");
  return (
    <li className={cls} data-task={task.key} data-pin={task.pin ?? undefined}>
      <div className="work-row">
        <span className="work-business">
          <span className="work-label">Business </span>
          {task.slug ? <a href={`/ops/prospects/${task.slug}`}>{task.business}</a> : task.business}
        </span>
        <span className="work-task">
          <span className="work-label">Task </span>
          {task.pin ? (
            <span className="work-pin" style={{ display: "block" }}>
              <Badge tone="bad">{WORK_PIN_LABEL[task.pin]}</Badge>
            </span>
          ) : null}
          <strong>{task.task}</strong>
          <span className="work-detail">{task.detail}</span>
          {task.thumb ? <img className="work-thumb" src={task.thumb} alt="The photo named in the request, as ops sees it" width={120} height={80} /> : null}
        </span>
        <span className="work-meta">
          <span>
            <span className="work-label">Priority </span>
            {task.done ? (
              <span className="ops-none">Closed</span>
            ) : (
              <Badge tone={task.priority === "now" ? "bad" : task.priority === "soon" ? "ok" : "muted"}>{priorityWords(task.priority)}</Badge>
            )}
          </span>
          <span className={`work-due${task.overdue ? " late" : ""}`}>
            <span className="work-label">Due </span>
            {task.done ? "Closed" : etDueWords(task.due, now)}
            {task.overdue ? ", late" : ""}
          </span>
          <span>
            <span className="work-label">Assignee </span>
            {assigneeWords(task.owner)}
          </span>
          <span>
            <span className="work-label">Status </span>
            {task.done ? <Badge tone="ok">{task.status}</Badge> : task.overdue ? <strong className="ops-err">{task.status}</strong> : task.status}
          </span>
        </span>
        <span className="work-act">
          <span className="work-label">Action </span>
          <TaskAction task={task} write={write} csrf={csrf} />
        </span>
      </div>
      <details className="work-history">
        <summary>History ({task.history.length})</summary>
        <ol>
          {task.history.map((h, i) => (
            <li key={i}>
              <time dateTime={h.at ?? undefined}>{when(h.at)}</time> {h.text}
            </li>
          ))}
        </ol>
      </details>
    </li>
  );
}

function TaskAction({ task, write, csrf }: { task: WorkTask; write: boolean; csrf: string | null }) {
  const link = task.href ? (
    <a className={`ops-btn ops-btn-s${task.done ? "" : " ops-btn-primary"}`} href={task.href}>
      {task.actionLabel}
    </a>
  ) : null;
  const cr = task.changeRequest;
  if (cr && write && csrf) {
    return (
      <>
        {link}
        {cr.status !== "in_progress" ? <StatusForm slug={cr.slug} id={cr.id} status="in_progress" csrf={csrf} label="Mark in progress" /> : null}
        <StatusForm
          slug={cr.slug}
          id={cr.id}
          status="done"
          csrf={csrf}
          label={cr.editId ? `Mark done with edit ${cr.editId.slice(0, 8)}` : "Mark done"}
          editId={cr.editId ?? undefined}
          done
        />
      </>
    );
  }
  const td = task.takedown;
  if (td && write && csrf) {
    return (
      <>
        {link}
        {td.scope === "photo" && td.removeHref ? (
          <a className="ops-btn ops-btn-s ops-btn-primary" href={td.removeHref}>
            Remove for good
          </a>
        ) : null}
        {td.scope === "photo" && td.holdOpen && td.mediaId ? (
          <TakedownForm verb="photo_restore" slug={td.slug} requestId={td.requestId} mediaId={td.mediaId} csrf={csrf} label="Restore" />
        ) : null}
        {td.requestId ? <TakedownForm verb="takedown_decline" slug={td.slug} requestId={td.requestId} csrf={csrf} label="Decline" /> : null}
      </>
    );
  }
  if (link) return link;
  if (task.cli) return <span className="work-cli">{task.cli}</span>;
  return <span className="ops-none">No action</span>;
}

function StatusForm({
  slug,
  id,
  status,
  csrf,
  label,
  done,
  editId,
}: {
  slug: string;
  id: string;
  status: string;
  csrf: string;
  label: string;
  done?: boolean;
  editId?: string;
}) {
  return (
    <form action="/ops/change-requests/act" method="post">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="status" value={status} />
      {editId ? <input type="hidden" name="editId" value={editId} /> : null}
      <input type="hidden" name="csrf" value={csrf} />
      <button type="submit" className={done ? "done" : undefined}>
        {label}
      </button>
    </form>
  );
}

/** Issue #257: one take-down close, to the allowlisted publishing route. */
function TakedownForm({ verb, slug, requestId, mediaId, csrf, label }: { verb: string; slug: string; requestId: string; mediaId?: string; csrf: string; label: string }) {
  return (
    <form action="/ops/publishing/act" method="post">
      <input type="hidden" name="action" value={verb} />
      <input type="hidden" name="slug" value={slug} />
      {requestId ? <input type="hidden" name="requestId" value={requestId} /> : null}
      {mediaId ? <input type="hidden" name="mediaId" value={mediaId} /> : null}
      <input type="hidden" name="csrf" value={csrf} />
      <button type="submit">{label}</button>
    </form>
  );
}

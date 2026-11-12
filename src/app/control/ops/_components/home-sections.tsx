import type { ReactNode } from "react";
import type { DashboardView } from "@/app/_lib/ops/dashboard";
import { dueWords, ownerWords, priorityWords, type HomeAction, type HomeActionsView } from "@/app/_lib/ops/home-actions";
import { pipelineTiles, type PipelineView } from "@/app/_lib/ops/pipeline";
import { Badge, EmptyState } from "./page-head";

/**
 * Home's sections (issue #169): Needs action today first, then the pipeline,
 * then whatever the page puts under Diagnostics. Pure and synchronous, like
 * `dashboard-sections.tsx`: the page does every read, these lay a view out,
 * and a test or the screenshot script renders them with
 * `renderToStaticMarkup`.
 *
 * Nothing here is a form or a server action (INV-28 clause 5). The one next
 * action on a row is a plain GET to a page or a confirm page; a row with no
 * page says in words what acts on it.
 */

export function NeedsActionToday({ actions, now }: { actions: HomeActionsView; now: Date }) {
  const count = actions.rows.length;
  return (
    <section className="ops-section" aria-labelledby="ops-today-h">
      <div className="ops-section-head">
        <h2 className="np-h3" id="ops-today-h">
          Needs action today
        </h2>
        <span className={`ops-count-pill ${count === 0 && actions.problems.length === 0 ? "zero" : "hot"}`}>
          {count === 0 ? "nothing open" : `${count} open${actions.overdue > 0 ? `, ${actions.overdue} overdue` : ""}`}
          {actions.problems.length > 0 ? `, ${actions.problems.length} problem${actions.problems.length === 1 ? "" : "s"}` : ""}
        </span>
      </div>
      {actions.problems.length > 0 ? (
        <ul className="ops-problems">
          {actions.problems.map((p, i) => (
            <li key={`problem-${i}`} role="alert">
              {p}
            </li>
          ))}
        </ul>
      ) : null}
      {count === 0 ? (
        <EmptyState
          title="All clear. Nothing needs action today."
          next="New work shows up here: change requests coming due, take-down requests, reviews, and notices owed to a business. Check the pipeline below for what to move next."
          href="/ops/work"
          label="Open the work queue"
        />
      ) : (
        <ol className="ops-actions">
          {actions.rows.map((row) => (
            <ActionRow key={row.key} row={row} now={now} />
          ))}
        </ol>
      )}
    </section>
  );
}

function ActionRow({ row, now }: { row: HomeAction; now: Date }) {
  const due = dueWords(row.work.due, now);
  return (
    <li className={row.overdue ? "overdue" : undefined}>
      <span className="ops-business">
        {row.slug ? <a href={`/ops/prospects/${row.slug}`}>{row.business}</a> : row.business}
      </span>
      <span className="ops-task">
        {row.task}
        <span className="ops-task-detail">{row.detail}</span>
      </span>
      <span className="ops-meta">
        <span>
          <span className="ops-cell-label">Priority </span>
          <Badge tone={row.work.priority === "now" ? "bad" : row.work.priority === "soon" ? "ok" : "muted"}>{priorityWords(row.work.priority)}</Badge>
        </span>
        <span className={`ops-due${row.overdue ? " late" : ""}`}>
          <span className="ops-cell-label">Due </span>
          {due}
          {row.overdue ? ", late" : ""}
        </span>
        <span>
          <span className="ops-cell-label">Owner </span>
          {ownerWords(row.work.owner)}
        </span>
      </span>
      <span className="ops-act">
        {row.href ? (
          <a className="ops-btn ops-btn-s ops-btn-primary" href={row.href}>
            {row.actionLabel}
          </a>
        ) : (
          <span className="ops-cli">{row.cli}</span>
        )}
      </span>
    </li>
  );
}

export function Pipeline({ view }: { view: PipelineView | null }) {
  return (
    <section className="ops-section" aria-labelledby="ops-pipe-h">
      <div className="ops-section-head">
        <h2 className="np-h3" id="ops-pipe-h">
          Pipeline
        </h2>
        <span className="ops-note">Outreach sites are public and unpaid; paid live sites are served by a plan. Never one number.</span>
      </div>
      {view ? (
        <ul className="ops-pipe">
          {pipelineTiles(view).map((t) => (
            <li key={t.key}>
              <span className="ops-pipe-label">{t.label}</span>
              {t.count === null ? <span className="ops-pipe-count ops-na">not read</span> : <span className="ops-pipe-count">{t.count}</span>}
              <a href={t.href}>Open</a>
            </li>
          ))}
        </ul>
      ) : (
        <p className="ops-empty">The pipeline was not read.</p>
      )}
      {view && view.unreadStages > 0 ? (
        <p className="ops-note" style={{ margin: "8px 0 0" }}>
          {view.unreadStages} business{view.unreadStages === 1 ? "" : "es"} could not be placed: a status read failed. They are listed as
          unread under Businesses.
        </p>
      ) : null}
    </section>
  );
}

/** The collapsed block for raw counts, source notes and technical explanations (issue #169, Home item 4). */
export function Diagnostics({ children, summary = "Diagnostics" }: { children: ReactNode; summary?: string }) {
  return (
    <details className="ops-diag">
      <summary>{summary}</summary>
      <div>{children}</div>
    </details>
  );
}

/** Stage counts the six tiles do not show, for Diagnostics. */
export function StageCounts({ view }: { view: DashboardView }) {
  const p = view.pipeline;
  if (!p) return null;
  return (
    <table className="ops-table">
      <thead>
        <tr>
          <th scope="col">Researching</th>
          <th scope="col">Draft ready</th>
          <th scope="col">Awaiting business review</th>
          <th scope="col">Ready to subscribe</th>
          <th scope="col">Active customer</th>
          <th scope="col">Paused or canceled</th>
          <th scope="col">Unread</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td className="ops-num">{p.byStage.researching}</td>
          <td className="ops-num">{p.byStage.draft_ready}</td>
          <td className="ops-num">{p.byStage.awaiting_business_review}</td>
          <td className="ops-num">{p.byStage.ready_to_subscribe}</td>
          <td className="ops-num">{p.byStage.active_customer}</td>
          <td className="ops-num">{p.byStage.paused_or_canceled}</td>
          <td className="ops-num">{p.unreadStages}</td>
        </tr>
      </tbody>
    </table>
  );
}

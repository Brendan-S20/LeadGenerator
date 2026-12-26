import type { ReactElement } from "react";
import type { ChangeRequestRow } from "@/lib/providers/db";
import { ownerTimeZone } from "@/lib/geo/us-states";
import { CHANGE_REQUEST_PAUSED_MESSAGE, type OwnerChangeRequestView } from "@/app/_lib/change-requests/store";

const STATUS_LABEL: Readonly<Record<ChangeRequestRow["status"], string>> = {
  received: "Received",
  in_progress: "In progress",
  done: "Done",
};

const PERIOD_LABEL: Readonly<Record<OwnerChangeRequestView["allowance"]["period"], string>> = {
  quarter: "calendar quarter",
  month: "month",
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/**
 * Issue #172: the period in words. The allowance's label is a key
 * ("2026-11", "2026 Q4"); an owner reads "November 2026" and "Q4 2026".
 */
export function periodWords(label: string): string {
  const month = /^(\d{4})-(\d{2})$/.exec(label);
  if (month) {
    const name = MONTHS[Number(month[2]) - 1];
    return name ? `${name} ${month[1]}` : label;
  }
  const quarter = /^(\d{4}) Q([1-4])$/.exec(label);
  return quarter ? `Q${quarter[2]} ${quarter[1]}` : label;
}


type Action = (formData: FormData) => Promise<void>;

/** What a filed request shows: a success line, never drawn as an error. */
export const CHANGE_REQUEST_SENT_MESSAGE = "Request received.";

export function ChangeRequestsSection({
  view,
  submitAction,
  message,
  paused = false,
  timeZone = ownerTimeZone(null),
}: {
  view: OwnerChangeRequestView | null;
  submitAction: Action;
  message?: string;
  /** Issue #255: the plan is paused, so its site is offline: no form, no turnaround promise, no due dates. */
  paused?: boolean;
  /** The business's own zone (`ownerTimeZone`) for the requested and due dates. Eastern when absent. */
  timeZone?: string;
}): ReactElement | null {
  if (view === null) return null;
  const fmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone });
  const left = Math.max(0, view.allowance.limit - view.used);
  return (
    <section className="change-requests np-card" aria-labelledby="change-requests-h">
      <div className="change-head">
        <div>
          <p className="np-eyebrow">Site changes</p>
          <h2 className="np-h2" id="change-requests-h">
            Request a change
          </h2>
        </div>
        <p className="change-allowance">
          {view.used} of {view.allowance.limit} used this {PERIOD_LABEL[view.allowance.period]}
        </p>
      </div>

      {paused ? (
        <p className="np-body change-promise">{CHANGE_REQUEST_PAUSED_MESSAGE}</p>
      ) : (
        <p className="np-body change-promise">
          We make each change within {view.allowance.turnaroundBusinessDays} business days of your request, not counting
          weekends. {left} left in {periodWords(view.periodLabel)}.
        </p>
      )}
      {message === CHANGE_REQUEST_SENT_MESSAGE ? (
        <p className="change-sent" role="status">
          {message}
        </p>
      ) : message && !(paused && message === CHANGE_REQUEST_PAUSED_MESSAGE) ? (
        <p className="np-error" role="alert">
          {message}
        </p>
      ) : null}

      {paused ? null : (
      <form action={submitAction} className="change-form">
        <label>
          <span>What should change?</span>
          <input name="summary" required maxLength={200} />
        </label>
        <label>
          <span>Which page?</span>
          <input name="pagePath" required maxLength={120} placeholder="/about" />
        </label>
        <label className="change-detail">
          <span>Optional detail</span>
          <textarea name="detail" maxLength={1000} rows={3} />
        </label>
        <button type="submit" className="np-btn np-btn-primary">
          Send request
        </button>
      </form>
      )}

      <div className="change-history">
        <h3 className="np-h3">Past requests</h3>
        {view.rows.length === 0 ? (
          <p className="np-body">No change requests yet.</p>
        ) : (
          <ul>
            {view.rows.map((row) => (
              <li key={row.id}>
                <div>
                  <p className="change-summary">{row.summary}</p>
                  <p className="np-small">
                    {row.pagePath}, {fmt.format(new Date(row.requestedAt))}
                  </p>
                  {row.dueAt && !paused ? <p className="np-small change-due">Due {fmt.format(new Date(row.dueAt))}</p> : null}
                  {row.detail ? <p className="np-small change-detail-text">{row.detail}</p> : null}
                </div>
                <span className={`change-status change-status-${row.status}`}>{STATUS_LABEL[row.status]}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

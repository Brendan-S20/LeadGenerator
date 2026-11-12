import { TableRegion } from "../_components/table-region";
import type { ChangeRequestUrgency } from "@/app/_lib/change-requests/allowance";
import type { OpsChangeRequestRow, OpsDoneChangeRequestRow } from "@/app/_lib/ops/change-requests";
import type { FactEditRow } from "@/lib/providers/db/types";
import { FIELD_LABELS } from "@/app/_lib/ops/fact-edit";
import type { FactEditField } from "@/lib/providers/db/fact-edits";
import { PageHead } from "@/app/control/ops/_components/page-head";

const FMT = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

const CSS = `
.change-ops-summary{margin:0 0 16px}
.change-ops-actions{display:flex;flex-wrap:wrap;gap:8px}
.change-ops-actions form{margin:0}
.change-ops-actions button{min-height:36px;padding:0 12px;border:1px solid var(--np-line);border-radius:var(--np-radius-s);
  background:var(--np-surface);font:inherit;font-weight:800;cursor:pointer}
.change-ops-actions button.done{background:var(--np-ink);border-color:var(--np-ink);color:var(--np-surface)}
.change-ops-detail{max-width:34ch;white-space:pre-wrap}
.change-ops-flag{display:inline-block;margin-top:4px;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:800;
  border:1px solid var(--np-line)}
.change-ops-flag.late{background:var(--np-ink);border-color:var(--np-ink);color:var(--np-surface)}
.change-ops-edit{margin:6px 0 0;font-size:13px;line-height:1.45}
.change-ops-edit a{font-weight:800}
.change-ops-done{margin-top:28px}
`;

/** "Edit 1a2b3c4d: Phone, Hours, Oct 28, 2026", for both tables. */
export function editLine(edit: FactEditRow): string {
  const fields = edit.fields.map((f) => FIELD_LABELS[f as FactEditField] ?? f).join(", ");
  return `Edit ${edit.id.slice(0, 8)}: ${fields}, ${FMT.format(new Date(edit.createdAt))}, by ${edit.operatorName}`;
}

const URGENCY_LABEL: Readonly<Record<ChangeRequestUrgency, string | null>> = {
  late: "Late",
  due_soon: "Due within 1 business day",
  on_track: null,
};

/** The /ops change request queue, pure so scripts/screenshot-change-requests.tsx can render it. */
export function ChangeRequestQueue({
  rows,
  done = [],
  write,
  csrf,
}: {
  rows: readonly OpsChangeRequestRow[];
  /** Recently done requests and their closing edits (issue #99). */
  done?: readonly OpsDoneChangeRequestRow[];
  write: boolean;
  csrf: string | null;
}) {
  const late = rows.filter((r) => r.urgency === "late").length;

  return (
    <main>
      <style>{CSS}</style>
      <PageHead
        current="/ops/work"
        title="Change requests"
        purpose="Owner-submitted site changes with a due date each, soonest first. Make the change, then mark it done."
        aside={
          <span className="ops-note">
            {rows.length} open, {late} late
          </span>
        }
      />
      <p className="ops-note change-ops-summary">
        Owner-submitted site changes, soonest due first. Due dates count business days from the received date, skipping
        Saturday and Sunday: Foundation 5, Growth 3, Command 2. This view sends no email.
      </p>

      {rows.length === 0 ? (
        <p className="ops-empty">Nothing waiting.</p>
      ) : (
        <TableRegion id="change-requests" note="Open requests only: received and in progress. Done requests stay in the owner's history.">
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">Tenant</th>
                <th scope="col">Request</th>
                <th scope="col">Page</th>
                <th scope="col">Status</th>
                <th scope="col">Received</th>
                <th scope="col">Due</th>
                <th scope="col">Act</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ request, tier, dueAt, urgency, edits }) => (
                <tr key={request.id}>
                  <td className="ops-wrap">
                    <a href={`/ops/prospects/${request.slug}`}>{request.slug}</a>
                  </td>
                  <td className="ops-wrap">
                    <strong>{request.summary}</strong>
                    {request.detail ? <p className="ops-note change-ops-detail">{request.detail}</p> : null}
                    {edits.map((edit) => (
                      <p key={edit.id} className="change-ops-edit">
                        {editLine(edit)}
                      </p>
                    ))}
                    {write ? (
                      <p className="change-ops-edit">
                        <a href={`/ops/prospects/${request.slug}?cr=${request.id}#facts`}>Edit facts for this request</a>
                      </p>
                    ) : null}
                  </td>
                  <td className="ops-wrap">{request.pagePath}</td>
                  <td>{request.status === "in_progress" ? "in progress" : request.status}</td>
                  <td className="ops-num">{FMT.format(new Date(request.requestedAt))}</td>
                  <td className="ops-num">
                    {FMT.format(new Date(dueAt))}
                    <span className="ops-note" style={{ display: "block", margin: 0 }}>
                      {tier}
                    </span>
                    {URGENCY_LABEL[urgency] ? (
                      <span className={`change-ops-flag ${urgency === "late" ? "late" : ""}`}>{URGENCY_LABEL[urgency]}</span>
                    ) : null}
                  </td>
                  <td>
                    {write && csrf ? (
                      <div className="change-ops-actions">
                        {request.status !== "in_progress" ? (
                          <StatusForm slug={request.slug} id={request.id} status="in_progress" csrf={csrf} label="Mark in progress" />
                        ) : null}
                        <StatusForm
                          slug={request.slug}
                          id={request.id}
                          status="done"
                          csrf={csrf}
                          label={edits[0] ? `Mark done with edit ${edits[0].id.slice(0, 8)}` : "Mark done"}
                          editId={edits[0]?.id}
                          done
                        />
                      </div>
                    ) : (
                      <span className="ops-none">read only</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableRegion>
      )}

      <section className="change-ops-done" aria-labelledby="change-done-head">
        <h2 id="change-done-head" className="np-h3">
          Recently done
        </h2>
        {done.length === 0 ? (
          <p className="ops-empty">No request is marked done yet.</p>
        ) : (
          <TableRegion id="change-requests-done" note="The latest done requests and the fact edit that closed each one.">
            <table className="ops-table">
              <thead>
                <tr>
                  <th scope="col">Tenant</th>
                  <th scope="col">Request</th>
                  <th scope="col">Done</th>
                  <th scope="col">Closed by</th>
                </tr>
              </thead>
              <tbody>
                {done.map(({ request, closedBy }) => (
                  <tr key={request.id}>
                    <td className="ops-wrap">
                      <a href={`/ops/prospects/${request.slug}`}>{request.slug}</a>
                    </td>
                    <td className="ops-wrap">
                      <strong>{request.summary}</strong>
                    </td>
                    <td className="ops-num">{request.statusChangedAt ? FMT.format(new Date(request.statusChangedAt)) : "not recorded"}</td>
                    <td className="ops-wrap">
                      {closedBy ? (
                        <a href={`/ops/prospects/${request.slug}#edit-${closedBy.id}`}>{editLine(closedBy)}</a>
                      ) : (
                        <span className="ops-none">No fact edit recorded</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableRegion>
        )}
      </section>
    </main>
  );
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

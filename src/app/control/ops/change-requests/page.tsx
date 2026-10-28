import { requireOperator } from "@/app/_lib/ops/require-operator";
import { currentWriteSession, opsSessionCookieValue } from "@/app/_lib/ops/write-session";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { listOpenChangeRequests } from "@/app/_lib/ops/change-requests";
import { TableRegion } from "../_components/table-region";
import type { ChangeRequestUrgency } from "@/app/_lib/change-requests/allowance";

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
`;

const URGENCY_LABEL: Readonly<Record<ChangeRequestUrgency, string | null>> = {
  late: "Late",
  due_soon: "Due within 1 business day",
  on_track: null,
};

export default async function OpsChangeRequestsPage() {
  await requireOperator();
  const [rows, write, cookie] = await Promise.all([listOpenChangeRequests(), currentWriteSession(), opsSessionCookieValue()]);
  const csrf = write && cookie ? opsCsrfToken(cookie) : null;
  const late = rows.filter((r) => r.urgency === "late").length;

  return (
    <main>
      <style>{CSS}</style>
      <div className="ops-head">
        <h1>Change requests</h1>
        <span className="ops-note" style={{ margin: 0 }}>
          {rows.length} open, {late} late
        </span>
      </div>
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
              {rows.map(({ request, tier, dueAt, urgency }) => (
                <tr key={request.id}>
                  <td className="ops-wrap">
                    <a href={`/ops/prospects/${request.slug}`}>{request.slug}</a>
                  </td>
                  <td className="ops-wrap">
                    <strong>{request.summary}</strong>
                    {request.detail ? <p className="ops-note change-ops-detail">{request.detail}</p> : null}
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
                        <StatusForm slug={request.slug} id={request.id} status="done" csrf={csrf} label="Mark done" done />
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
}: {
  slug: string;
  id: string;
  status: string;
  csrf: string;
  label: string;
  done?: boolean;
}) {
  return (
    <form action="/ops/change-requests/act" method="post">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="status" value={status} />
      <input type="hidden" name="csrf" value={csrf} />
      <button type="submit" className={done ? "done" : undefined}>
        {label}
      </button>
    </form>
  );
}

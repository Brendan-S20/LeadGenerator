import type { ReactElement } from "react";
import { OPS_WRITES_LIMIT, type OpsManagerRow, type OpsManagerView, type OpsWriteRow } from "@/app/_lib/gbp/views";
import { TableRegion } from "../_components/table-region";
import { PageHead } from "@/app/control/ops/_components/page-head";

/**
 * /ops: Business Profile manager invitations and acceptance (finding 4 on PR
 * #147), and the recent writes to owners' profiles (#64). Read only. Pure, so a test and the screenshot script can render it.
 * While `GBP_ENABLED` is false it shows one line and reads nothing.
 */

const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });
const day = (d: Date | null) => (d ? DAY.format(d) : "");
const MOMENT = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
/** `removalDueBy` is a calendar date at UTC midnight; read it in UTC so it never shows a day early. */
const DUE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

const CSS = `
.gbp-ops .gbp-flag{display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:800;border:1px solid var(--np-line)}
.gbp-ops .gbp-flag.bad{background:var(--np-ink);border-color:var(--np-ink);color:var(--np-surface)}
.gbp-ops .gbp-counts{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 16px;padding:0;list-style:none}
.gbp-ops .gbp-counts li{padding:6px 10px;border:1px solid var(--np-line);border-radius:var(--np-radius-s);font-weight:800}
.gbp-ops h2{margin:28px 0 8px;font-size:18px}
.gbp-ops .gbp-sub{margin-top:4px;font-size:12px;color:var(--np-ink-muted)}
`;

export const STATE_LABEL: Readonly<Record<OpsManagerRow["state"], string>> = {
  invited: "Invited",
  pending: "Pending",
  accepted: "Accepted",
  declined: "Declined",
  removed: "Removed",
};

const FAILURE_LABEL: Readonly<Record<NonNullable<OpsManagerRow["failure"]>, string>> = {
  accept_failed: "Accept failed",
  location_unresolved: "Location not resolved",
  decline_failed: "Decline failed",
  remove_failed: "Remove failed",
};

function RecentWrites({ writes }: { writes: readonly OpsWriteRow[] | null }): ReactElement {
  return (
    <>
      <h2>Recent profile writes</h2>
      {writes === null ? (
        <p className="ops-note">Recent writes could not be read. Reload to try again.</p>
      ) : writes.length === 0 ? (
        <p className="ops-empty">No profile writes yet.</p>
      ) : (
        <TableRegion id="gbp-writes" note={`The newest ${OPS_WRITES_LIMIT} at most, newest first, Eastern time. A notice is late after 36 hours (INV-2).`}>
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">Tenant</th>
                <th scope="col">Written</th>
                <th scope="col">What</th>
                <th scope="col">Owner notice</th>
              </tr>
            </thead>
            <tbody>
              {writes.map((w, i) => (
                <tr key={`${w.tenantSlug}-${i}`}>
                  <td className="ops-mono">{w.tenantSlug}</td>
                  <td>{MOMENT.format(w.performedAt)}</td>
                  <td>{w.what}</td>
                  <td>{w.notifiedAt ? MOMENT.format(w.notifiedAt) : <span className={`gbp-flag${w.noticeLate ? " bad" : ""}`}>{w.noticeLate ? "Late, not sent" : "Not sent"}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableRegion>
      )}
    </>
  );
}

export function GbpManagerOps({ view }: { view: OpsManagerView }): ReactElement {
  return (
    <main className="gbp-ops">
      <style>{CSS}</style>
      <PageHead current="/ops/gbp" title="Business Profile managers" purpose="Manager invitations from owners' Google Business Profiles, their state, and what we have written." />
      {view.kind === "off" ? (
        <p className="ops-note">Off. GBP_ENABLED is false, so nothing here is read and no invitation is accepted.</p>
      ) : view.kind === "unavailable" ? (
        <p className="ops-note">No Business Profile store is available in this backend (files mode, or the database adapter is not configured).</p>
      ) : (
        <>
          <ul className="gbp-counts" aria-label="Invitations by state">
            {(Object.keys(STATE_LABEL) as Array<OpsManagerRow["state"]>).map((s) => (
              <li key={s}>
                {STATE_LABEL[s]}: {view.counts[s]}
              </li>
            ))}
            <li>Failing: {view.failing}</li>
            <li>Removal overdue: {view.overdue}</li>
          </ul>
          {view.rows.length === 0 ? (
            <p className="ops-empty">No invitations yet.</p>
          ) : (
            <TableRegion id="gbp-invites" note="Failed and overdue rows first. A removal is due seven business days after it was requested (INV-5).">
              <table className="ops-table">
                <thead>
                  <tr>
                    <th scope="col">Tenant</th>
                    <th scope="col">State</th>
                    <th scope="col">Invited</th>
                    <th scope="col">Accepted</th>
                    <th scope="col">Location</th>
                    <th scope="col">Problem</th>
                    <th scope="col">Removal due</th>
                  </tr>
                </thead>
                <tbody>
                  {view.rows.map((r, i) => (
                    <tr key={`${r.tenantSlug}-${i}`}>
                      <td className="ops-mono">
                        {r.tenantSlug}
                        {(r.locationPosition ?? 1) > 1 ? <div className="gbp-sub">Location {r.locationPosition}</div> : null}
                      </td>
                      <td>
                        {STATE_LABEL[r.state]}
                        {r.declineReason ? <div className="gbp-sub">{r.declineReason}</div> : null}
                      </td>
                      <td>{day(r.invitedAt)}</td>
                      <td>{day(r.acceptedAt)}</td>
                      <td className="ops-mono">{r.locationId ?? ""}</td>
                      <td>
                        {r.failure ? (
                          <span className="gbp-flag bad">
                            {FAILURE_LABEL[r.failure]}
                            {r.failureKind ? `: ${r.failureKind}` : ""}
                          </span>
                        ) : null}
                        {r.failureAt ? <div className="gbp-sub">{day(r.failureAt)}</div> : null}
                      </td>
                      <td>
                        {r.removalDueBy ? (
                          <span className={`gbp-flag${r.removalOverdue ? " bad" : ""}`}>
                            {r.removalOverdue ? `Overdue, ${DUE.format(r.removalDueBy)}` : DUE.format(r.removalDueBy)}
                          </span>
                        ) : (
                          ""
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableRegion>
          )}
          <RecentWrites writes={view.writes} />
        </>
      )}
    </main>
  );
}

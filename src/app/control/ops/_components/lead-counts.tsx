import type { ReactElement } from "react";
import type { OpsLeadView } from "@/app/_lib/leads/counts";

/**
 * /ops, quote requests (ADR-0028 decision 6): counts only, never a requester's
 * name, phone, email or message. Read only, like the rest of the overview.
 */
export function OpsLeadCounts({ view }: { view: OpsLeadView }): ReactElement {
  return (
    <section aria-labelledby="ops-leads-h">
      <h2 className="np-h3" id="ops-leads-h" style={{ margin: "28px 0 10px" }}>
        Quote requests
      </h2>
      <p className="ops-note">
        {view.enabled ? "Lead form: on (LEAD_FORM_ENABLED)." : "Lead form: off. Every site's form is inert (LEAD_FORM_ENABLED unset)."}{" "}
        {view.counts === null ? "There is no lead store yet (Db.siteLeads), so nothing can be stored." : null}
      </p>
      {view.counts !== null ? (
        <table className="ops-table">
          <thead>
            <tr>
              <th scope="col">Stored</th>
              <th scope="col">Not yet emailed</th>
              <th scope="col">Past purge date</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="ops-num">{view.counts.stored}</td>
              <td className="ops-num">{view.counts.unnotified}</td>
              <td className={view.counts.pastPurge > 0 ? "ops-num ops-err" : "ops-num"}>{view.counts.pastPurge}</td>
            </tr>
          </tbody>
        </table>
      ) : null}
      {view.counts !== null && view.counts.pastPurge > 0 ? (
        <p className="ops-err">A stored request is past its purge date. The daily purge has not run or has failed.</p>
      ) : null}
    </section>
  );
}

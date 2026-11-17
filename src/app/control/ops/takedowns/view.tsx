import { overdueLabel, takedownDueAt, takedownUrgency } from "@/app/_lib/takedown/deadline";
import { etDay } from "@/app/_lib/ops/et-time";
import type { TakedownRequestRow } from "@/lib/providers/db";
import { TableRegion } from "../_components/table-region";
import { PageHead } from "@/app/control/ops/_components/page-head";

/**
 * The take-down queue's markup (issue #98, item 5; issue #41 for the
 * deadline column). Its own module so the page file exports only its page
 * fields and the screenshot script and tests can render it with rows.
 */

const RELATIONSHIP: Readonly<Record<TakedownRequestRow["relationship"], string>> = {
  owner: "Owner",
  staff: "Works there",
  other: "Other",
};

/** The Eastern calendar day (#250): the deadline is counted on Eastern days, so the columns show them. */
const day = (iso: string) => etDay(Date.parse(iso));

export function OpsTakedownsView({ rows: read, now }: { rows: { rows: TakedownRequestRow[]; unread: boolean }; now: Date }) {
  const { rows, unread } = read;
  const open = rows.filter((r) => r.resolvedAt === null).length;
  const overdue = rows.filter((r) => takedownUrgency(r, now) === "overdue").length;

  return (
    <main>
      <PageHead
        current="/ops/work/takedowns"
        title="Take-down requests"
        purpose="Businesses that asked us to take their outreach site down. Each is due within 1 business day."
        aside={
          <span className="ops-note">
            {open} open{overdue > 0 ? `, ${overdue} overdue` : ""}
          </span>
        }
      />
      <p className="ops-note">
        Sent from the link at the bottom of an outreach site. To honor one, open the business, check the request is from the business,
        and use Take offline with &ldquo;The business asked us to take it down&rdquo;. That closes every open request for it. The site is
        noindex from the moment the request is logged; the notice promises removal within 1 business day.
      </p>
      {unread ? (
        <p className="ops-err">The request queue could not be read (0039 not applied, or a read failed).</p>
      ) : rows.length === 0 ? (
        <p className="ops-empty">No requests.</p>
      ) : (
        <TableRegion id="takedowns" note="Open first, oldest first.">
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">Business</th>
                <th scope="col">From</th>
                <th scope="col">Message</th>
                <th scope="col">Received</th>
                <th scope="col">Due</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="ops-wrap">
                    <a href={`/ops/prospects/${r.slug}`}>{r.slug}</a>
                  </td>
                  <td className="ops-wrap">
                    {r.requesterName}
                    <p className="ops-note">
                      {r.requesterEmail} · {RELATIONSHIP[r.relationship]}
                    </p>
                  </td>
                  <td className="ops-wrap">{r.message ?? <span className="ops-none">none</span>}</td>
                  <td className="ops-num">{day(r.receivedAt)}</td>
                  <td className="ops-num">{r.resolvedAt === null ? day(takedownDueAt(new Date(r.receivedAt)).toISOString()) : ""}</td>
                  <td>
                    {r.resolvedAt === null ? (
                      takedownUrgency(r, now) === "overdue" ? (
                        <strong className="ops-err">overdue, {overdueLabel(r, now)}</strong>
                      ) : (
                        <strong>open</strong>
                      )
                    ) : (
                      <>
                        {r.resolution === "taken_offline" ? "taken offline" : "declined"}, {day(r.resolvedAt)}
                      </>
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

import { overdueLabel, takedownDueAt, takedownUrgency } from "@/app/_lib/takedown/deadline";
import { etDay } from "@/app/_lib/ops/et-time";
import type { SitePhotoHoldRow, TakedownRequestRow } from "@/lib/providers/db";
import { openHoldOn } from "@/app/_lib/takedown/holds";
import { SCOPE_WORDS } from "@/app/_lib/ops/work-queue";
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

/** Issue #257: how a closed request ended, in the operator's words. */
const CLOSED: Readonly<Record<NonNullable<TakedownRequestRow["resolution"]>, string>> = {
  taken_offline: "taken offline",
  declined: "declined",
  photo_removed: "photo removed",
  text_fixed: "line fixed",
};

export function OpsTakedownsView({
  rows: read,
  now,
  holds = [],
}: {
  rows: { rows: TakedownRequestRow[]; unread: boolean };
  now: Date;
  /** Issue #257: every photo hold, for the held mark. */
  holds?: readonly SitePhotoHoldRow[];
}) {
  const { rows, unread } = read;
  const open = rows.filter((r) => r.resolvedAt === null).length;
  const overdue = rows.filter((r) => takedownUrgency(r, now) === "overdue").length;

  return (
    <main>
      <PageHead
        current="/ops/work/takedowns"
        title="Take-down requests"
        purpose="Requests to take a site, a photo or a line down. Each is due within 1 business day. A named photo is swapped for a placeholder when the request comes in."
        aside={
          <span className="ops-note">
            {open} open{overdue > 0 ? `, ${overdue} overdue` : ""}
          </span>
        }
      />
      <p className="ops-note">
        Sent from the link at the bottom of an outreach site. To honor one, open the business, check the request is from the business,
        and use Take offline with &ldquo;The business asked us to take it down&rdquo;. That closes every open request for it. The site is
        noindex from the moment the request is logged; the notice promises removal within 1 business day. For a photo, use Remove for good or
        Restore. For a line, fix it in the facts, then Decline.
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
                <th scope="col">What</th>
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
                    {SCOPE_WORDS[r.scope]}
                    {openHoldOn(holds, r.slug, r.mediaId) ? <strong> (photo held)</strong> : null}
                    {r.target ? <p className="ops-note">{r.target}</p> : null}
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
                        {r.resolution ? CLOSED[r.resolution] : "closed"}, {day(r.resolvedAt)}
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

import type { ReactElement } from "react";
import { countLine, LEAD_COPY, weekOfLine } from "@/app/_lib/leads/copy";
import type { WeekCount } from "@/app/_lib/leads/counts";

/**
 * The owner's weekly quote-request count on /account (ADR-0028 decision 8;
 * ll1 Part 1, the count's definition; ll3b LC-K1 to K6, verbatim from
 * `LEAD_COPY`). `page.tsx` passes weeks only under `ownerLeadCountVisible`
 * (the switch on, LL2-S1 included, and a published site); otherwise this
 * renders nothing. Every week from publish is a row, zeros included, and the
 * row says the count and nothing else: no benchmark, trend, value or
 * comparison. K3 renders only while the not-a-request control renders.
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function weekLabel(iso: string): string {
  const [, m, d] = iso.split("-").map(Number) as [number, number, number];
  return `${MONTHS[m - 1]} ${d}`;
}

export function LeadCountSection({ weeks, notRequestControl }: { weeks: readonly WeekCount[] | null; notRequestControl: boolean }): ReactElement | null {
  if (weeks === null || weeks.length === 0) return null;
  const none = weeks.every((w) => w.count === 0);
  return (
    <section className="lead-counts" aria-labelledby="lead-counts-h">
      <h2 className="np-h2" id="lead-counts-h">
        {LEAD_COPY.COUNT_HEADING}
      </h2>
      <p className="np-help">{LEAD_COPY.COUNT_NOTE}</p>
      {notRequestControl ? <p className="np-help">{LEAD_COPY.COUNT_NOT_REQUEST_NOTE}</p> : null}
      <table>
        <tbody>
          {weeks.map((w) => (
            <tr key={w.weekStart}>
              <th scope="row">{weekOfLine(weekLabel(w.weekStart))}</th>
              <td>{countLine(w.count)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {none ? <p className="np-body">{LEAD_COPY.COUNT_EMPTY}</p> : null}
    </section>
  );
}

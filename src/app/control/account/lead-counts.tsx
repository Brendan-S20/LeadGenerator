import type { ReactElement } from "react";
import { LEAD_COUNT_PENDING } from "@/app/_lib/leads/copy";
import type { WeekCount } from "@/app/_lib/leads/counts";

/**
 * The owner's weekly quote-request count on /account (ADR-0028 decision 8).
 * `page.tsx` passes weeks only under `ownerLeadCountVisible` (the switch on
 * and a published site); otherwise this renders nothing. Every week from
 * publish is a row, zeros included, and the row says the count and nothing
 * else: no benchmark, trend, value or comparison. Words are PENDING growth's
 * draft (`LEAD_COUNT_PENDING`).
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function weekLabel(iso: string): string {
  const [, m, d] = iso.split("-").map(Number) as [number, number, number];
  return `${MONTHS[m - 1]} ${d}`;
}

export function LeadCountSection({ weeks }: { weeks: readonly WeekCount[] | null }): ReactElement | null {
  if (weeks === null || weeks.length === 0) return null;
  return (
    <section className="lead-counts" aria-labelledby="lead-counts-h">
      <h2 className="np-h2" id="lead-counts-h">
        {LEAD_COUNT_PENDING.heading}
      </h2>
      <table>
        <tbody>
          {weeks.map((w) => (
            <tr key={w.weekStart}>
              <th scope="row">{LEAD_COUNT_PENDING.weekOf(weekLabel(w.weekStart))}</th>
              <td>{w.count}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="np-help">{LEAD_COUNT_PENDING.note}</p>
    </section>
  );
}

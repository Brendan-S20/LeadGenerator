import type { ReactElement } from "react";
import type { OpsSpikesView } from "@/app/_lib/sms/ops";
import { OPS_SPIKE_DAYS, OPS_SPIKE_ROWS } from "@/app/_lib/sms/ops";
import { displayTime } from "@/app/_lib/call-tracking/log";

/** Issue #12: every tenant's texts or call-minutes spike in one read-only list. Nothing was stopped or slowed. */
export function OpsSpikesSection({ view, timeZone }: { view: OpsSpikesView; timeZone: string }): ReactElement {
  return (
    <section id="spikes" aria-labelledby="spikes-h">
      <h2 id="spikes-h" className="np-h3 ops-sec">
        Usage spikes
      </h2>
      <p className="ops-note">
        Last {OPS_SPIKE_DAYS} days, newest first, up to {OPS_SPIKE_ROWS} rows. Read only: nothing was stopped or slowed.
      </p>
      {view.kind === "error" ? (
        <p className="ops-note">Not readable here. Migration 0050 is not applied, or the store failed.</p>
      ) : view.spikes.length === 0 ? (
        <p className="ops-note">No spikes in the last {OPS_SPIKE_DAYS} days.</p>
      ) : (
        <div className="ops-scroll" role="region" aria-labelledby="spikes-h" tabIndex={0}>
          <table className="ops-table">
            <thead>
              <tr>
                <th>Business</th>
                <th>Resource</th>
                <th>Day</th>
                <th>Count vs daily average</th>
                <th>Fired</th>
              </tr>
            </thead>
            <tbody>
              {view.spikes.map((a) => (
                <tr key={a.id}>
                  <td>
                    <a href={`/ops/prospects/${encodeURIComponent(a.slug)}`}>{a.slug}</a>
                  </td>
                  <td>{a.resource === "texts" ? "Texts" : "Call minutes"}</td>
                  <td className="ops-mono">{a.key}</td>
                  <td>
                    {a.count} vs {a.baseline} a day
                  </td>
                  <td className="ops-mono">{displayTime(a.at, timeZone)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

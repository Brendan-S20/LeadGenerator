import type { ReactElement } from "react";
import type { OpsCallView } from "@/app/_lib/call-tracking/ops";
import { CALLER_ID_LABELS, SOURCE_LABELS } from "@/app/_lib/call-tracking/copy";
import { displayPhone } from "@/app/_lib/call-tracking/log";
import { CALL_TRACKING_CSS, CallLogTable } from "@/app/control/account/call-tracking";

/**
 * Issue #11: the tenant's call tracking, read only: its numbers and settings,
 * its recording consent record, and the same call log the owner sees. Times
 * read in the business's zone. No form.
 */
export function OpsCallTrackingSection({ view, timeZone, live }: { view: OpsCallView; timeZone: string; live: boolean }): ReactElement | null {
  // Hidden while CALL_TRACKING_LIVE is false: nothing can be bought or logged then, and in
  // postgres mode the store refuses until 0049 is applied.
  if (!live) return null;
  return (
    <section className="calls-own" id="calls">
      <style>{CALL_TRACKING_CSS}</style>
      <h2 className="np-h3 ops-sec">Call tracking</h2>
      {view.kind === "error" ? (
        <p className="ops-note">Not readable here. Migration 0049 is not applied, or the store failed.</p>
      ) : (
        <>
          {view.numbers.length === 0 ? (
            <p className="ops-note">No tracking number.</p>
          ) : (
            view.numbers.map((n) => (
              <dl className="ops-kv" key={n.id}>
                <dt>Number ({SOURCE_LABELS[n.source]})</dt>
                <dd>{displayPhone(n.e164)}</dd>
                <dt>Forwards to</dt>
                <dd>{displayPhone(n.forwardTo)}</dd>
                <dt>Owner sees</dt>
                <dd>{CALLER_ID_LABELS[n.callerIdMode]}</dd>
                <dt>Recording</dt>
                <dd>{n.recordingEnabled ? `On, grant ${n.recordingGrantId}` : "Off"}</dd>
                <dt>Bought</dt>
                <dd>{n.provisionedAt.slice(0, 10)}</dd>
              </dl>
            ))
          )}
          {view.grants.length > 0 ? (
            <>
              <h3 className="np-h3">Recording consent</h3>
              <ul>
                {view.grants.map((g) => (
                  <li key={g.id}>
                    {g.grantedAt.slice(0, 10)} by {g.grantedBy}
                    {g.revokedAt ? `, turned off ${g.revokedAt.slice(0, 10)}` : ", live"}: &ldquo;{g.evidence}&rdquo;
                  </li>
                ))}
              </ul>
              <ul>
                {view.actions.map((a) => (
                  <li key={a.id} className="ops-mono">
                    {a.performedAt} {a.action} grant {a.consentGrantId}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          <h3 className="np-h3">Calls</h3>
          <CallLogTable rows={view.calls} timeZone={timeZone} />
          {view.totalCalls > view.calls.length ? <p className="ops-note">Showing the newest {view.calls.length} of {view.totalCalls}.</p> : null}
        </>
      )}
    </section>
  );
}

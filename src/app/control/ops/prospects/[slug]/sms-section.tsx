import type { ReactElement } from "react";
import type { InboundStatus, OpsSmsView } from "@/app/_lib/sms/ops";
import { displayPhone, displayTime } from "@/app/_lib/call-tracking/log";
import { SMS_CSS, ThreadView } from "@/app/control/account/sms";

const INBOUND_LABEL: Record<InboundStatus, string> = {
  ready: "Ready: signed with the tenant's subaccount token",
  main_account: "Ready: in our main account",
  no_account: "Refused: no texting subaccount yet",
  closed: "Refused: texting account closed",
  other_account: "Refused: number is in another subaccount",
};

/**
 * Issue #12: the tenant's texting, read only: registration status and any
 * rejection with whose fault it was, the subaccount's lifecycle steps, the
 * spike flag and usage alerts, the metering ledger, consent events and the
 * same threads the owner sees. No form.
 */
export function OpsSmsSection({ view, timeZone, live }: { view: OpsSmsView; timeZone: string; live: boolean }): ReactElement {
  return (
    <section className="sms-own" id="texts">
      <style>{SMS_CSS}</style>
      <h2 className="np-h3 ops-sec">Texting</h2>
      {live ? null : <p className="ops-note">SMS_TEXT_BACK_LIVE is false: no text is sent, received or offered, and no subaccount is created.</p>}
      {view.kind === "error" ? (
        <p className="ops-note">Not readable here. Migration 0050 is not applied, or the store failed.</p>
      ) : (
        <>
          {view.spikeFlag ? (
            <p className="ops-note" role="status">
              <strong>Usage spike flagged.</strong> See the alerts below. Nothing was stopped or slowed.
            </p>
          ) : null}
          {/* One div per pair, as every other .ops-kv card: the grid lays out pairs, never loose dt and dd cells. */}
          <dl className="ops-kv">
            <div>
              <dt>Registration</dt>
              <dd>{view.account?.registrationStatus ?? "not_started"}</dd>
            </div>
            {view.sender ? (
              <div>
                <dt>Text-back sender</dt>
                <dd>{view.sender.ready ? "Ready" : `Not ready, missing: ${view.sender.missing}`}</dd>
              </div>
            ) : null}
            <div>
              <dt>Subaccount</dt>
              <dd className="ops-mono">{view.account?.subaccountSid ?? "none"}</dd>
            </div>
            {view.account?.registrationStatus === "rejected" ? (
              <>
                <div>
                  <dt>Rejected because</dt>
                  <dd>{view.account.rejectionReason}</dd>
                </div>
                <div>
                  <dt>Whose mistake</dt>
                  <dd>{view.account.rejectionFault === "customer" ? "The customer's details (a resubmit is billed to them)" : "Ours (a resubmit is not billed)"}</dd>
                </div>
              </>
            ) : null}
            <div>
              <dt>Missed call text</dt>
              <dd>{view.account?.textBackTemplate ?? "Off"}</dd>
            </div>
          </dl>
          <h3 className="np-h3">Inbound texts by number</h3>
          {view.inbound.length === 0 ? (
            <p className="ops-note">No live tracking number.</p>
          ) : (
            <ul>
              {view.inbound.map((n) => (
                <li key={n.e164}>
                  {displayPhone(n.e164)} ({n.source}): {INBOUND_LABEL[n.status]}
                </li>
              ))}
            </ul>
          )}
          {view.steps.length > 0 ? (
            <ul>
              {view.steps.map((s) => (
                <li key={s.id} className="ops-mono">
                  {displayTime(s.at, timeZone)} {s.step} {s.target}
                </li>
              ))}
            </ul>
          ) : null}
          {view.alerts.length > 0 ? (
            <>
              <h3 className="np-h3">Usage alerts</h3>
              <ul>
                {view.alerts.map((a) => (
                  <li key={a.id}>
                    {a.key} {a.kind === "spike" ? "spike" : "80% notice"}, {a.resource === "texts" ? "texts" : "call minutes"}: {a.count} against{" "}
                    {a.kind === "spike" ? `a daily average of ${a.baseline}` : `${a.baseline} included`}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          {view.ledger.length > 0 ? (
            <>
              <h3 className="np-h3">Metering records (not invoiced from here)</h3>
              <ul>
                {view.ledger.map((l) => (
                  <li key={l.id}>
                    {l.periodKey} {l.lineItem}: {l.units} at ${(l.unitCents / 100).toFixed(2)} = ${(l.amountCents / 100).toFixed(2)}
                    {l.billable ? "" : " (ours, not billed)"}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          {view.consent.length > 0 ? (
            <>
              <h3 className="np-h3">Consent events</h3>
              <ul>
                {view.consent.map((c) => (
                  <li key={c.id} className="ops-mono">
                    {displayTime(c.at, timeZone)} {displayPhone(c.phone)} {c.event} ({c.promptVersion ? `${c.source}, ${c.promptVersion.slice(0, 12)}` : c.source})
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          <h3 className="np-h3">Threads</h3>
          {view.threads.length === 0 ? <p className="ops-note">No texts.</p> : null}
          {view.threads.map((t) => (
            <div className="sms-thread" key={t.counterpart}>
              <h4>
                {displayPhone(t.counterpart)}
                {t.optedOut ? " (opted out)" : ""}
              </h4>
              <ThreadView thread={t} timeZone={timeZone} />
            </div>
          ))}
        </>
      )}
    </section>
  );
}

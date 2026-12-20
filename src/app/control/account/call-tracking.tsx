import type { ReactElement } from "react";
import type { OwnerCallView } from "@/app/_lib/call-tracking/owner";
import type { CallRow, TrackingNumberRow } from "@/lib/providers/db/call-tracking";
import { CALLER_ID_MODES } from "@/lib/providers/db/call-tracking";
import {
  CALLER_ID_LABELS,
  CALLER_ID_LEGEND,
  CALLER_ID_SAVE,
  FORWARDS_LABEL,
  LOG_CSV,
  LOG_EMPTY,
  LOG_FILTER,
  LOG_FROM,
  LOG_HEADING,
  LOG_SOURCE,
  LOG_TO,
  LOG_TRUNCATED,
  NUMBER_LABEL,
  OWNER_MESSAGES,
  PROVISION_BUTTON,
  RECORDING_AGREE_LABEL,
  RECORDING_HEADING,
  RECORDING_OFF_BUTTON,
  RECORDING_OFF_LINE,
  RECORDING_ON_BUTTON,
  RECORDING_ON_LINE,
  SECTION_HEADING,
  SECTION_INTRO,
  SITE_LINE,
  SOURCE_LABELS,
  STATUS_LABELS,
} from "@/app/_lib/call-tracking/copy";
import { displayDuration, displayPhone, displayTime, filterQuery } from "@/app/_lib/call-tracking/log";

type Action = (formData: FormData) => Promise<void>;

/** The line for `?calls=`, from fixed copy only. */
export function callTrackingMessage(value: string | undefined): { readonly tone: "ok" | "error"; readonly line: string } | undefined {
  if (value === undefined || !(value in OWNER_MESSAGES)) return undefined;
  const ok = ["provisioned", "exists", "callerid", "recording_on", "recording_off"].includes(value);
  return { tone: ok ? "ok" : "error", line: OWNER_MESSAGES[value]! };
}

export const CALL_TRACKING_CSS = `
.calls-own{margin:24px 0}
.calls-own .np-h2{margin:0 0 8px}
.calls-own h3{margin:20px 0 8px;font-size:18px}
.calls-note{margin:0 0 12px;font-size:14px;color:var(--np-ink-muted)}
.calls-msg{margin:0 0 14px;padding:10px 12px;border-radius:var(--np-radius-s);border:1px solid var(--np-line)}
.calls-msg p{margin:0}
.calls-msg-ok{border-color:var(--np-accent)}
.calls-msg-error{border-color:var(--np-danger)}
.calls-number{margin:0 0 4px;font-size:24px;font-weight:800;letter-spacing:-.01em}
.calls-own fieldset{border:0;margin:0 0 12px;padding:0}
.calls-own legend{font-weight:800;margin:0 0 6px;padding:0}
.calls-radio{display:grid;grid-template-columns:auto 1fr;gap:10px;align-items:center;min-height:44px}
.calls-radio input,.calls-agree input{width:20px;height:20px;margin:0}
.calls-agree{display:grid;grid-template-columns:auto 1fr;gap:10px;align-items:center;min-height:44px;margin:0 0 12px}
.calls-statement{margin:0 0 12px;padding:12px 14px;border:1px solid var(--np-line);border-radius:var(--np-radius-s)}
.calls-own button,.calls-own .np-btn{min-height:44px}
.calls-own form{margin:0 0 14px}
.calls-filter{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-end}
.calls-filter label{display:grid;gap:4px;font-weight:800;font-size:14px}
.calls-filter input,.calls-filter select{min-height:44px}
.calls-table-wrap{overflow-x:auto;margin:0 0 12px}
.calls-table{width:100%;border-collapse:collapse;font-size:14px}
.calls-table th,.calls-table td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--np-line);white-space:nowrap}
@media (max-width:560px){
.calls-table,.calls-table tbody{display:block}
.calls-table thead{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
.calls-table tr{display:grid;grid-template-columns:1fr 1fr;gap:6px 12px;padding:10px 0;border-bottom:1px solid var(--np-line)}
.calls-table td{padding:0;border:0;white-space:normal;overflow-wrap:anywhere}
.calls-table td::before{content:attr(data-label);display:block;font-size:12px;font-weight:800;color:var(--np-ink-muted)}
}
`;

/** The call log as a table. Shared with /ops, where it is read only. */
export function CallLogTable({ rows, timeZone }: { rows: readonly CallRow[]; timeZone: string }): ReactElement {
  if (rows.length === 0) return <p className="calls-note">{LOG_EMPTY}</p>;
  return (
    <div className="calls-table-wrap">
      <table className="calls-table" role="table">
        <thead role="rowgroup">
          <tr role="row">
            <th scope="col" role="columnheader">Time</th>
            <th scope="col" role="columnheader">Length</th>
            <th scope="col" role="columnheader">Caller</th>
            <th scope="col" role="columnheader">Result</th>
            <th scope="col" role="columnheader">Source</th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map((r) => (
            <tr key={r.id} role="row">
              <td role="cell" data-label="Time">{displayTime(r.startedAt, timeZone)}</td>
              <td role="cell" data-label="Length">{displayDuration(r.durationSeconds)}</td>
              <td role="cell" data-label="Caller">{displayPhone(r.caller)}</td>
              <td role="cell" data-label="Result">{STATUS_LABELS[r.status]}</td>
              <td role="cell" data-label="Source">{SOURCE_LABELS[r.source]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Issue #11: call tracking in /account, Command only. Plain forms posting to
 * server actions, and a GET form for the log's filters. Not rendered while
 * CALL_TRACKING_LIVE is false or for any other plan.
 */
export function CallTrackingSection({
  view,
  timeZone,
  provisionAction,
  callerIdAction,
  recordingOnAction,
  recordingOffAction,
  message,
}: {
  view: OwnerCallView | null;
  timeZone: string;
  provisionAction: Action;
  callerIdAction: Action;
  recordingOnAction: Action;
  recordingOffAction: Action;
  message?: ReturnType<typeof callTrackingMessage>;
}): ReactElement | null {
  if (view === null || view.kind === "hidden") return null;
  return (
    <section className="calls-own np-card" id="calls" aria-labelledby="calls-h">
      <style>{CALL_TRACKING_CSS}</style>
      <h2 className="np-h2" id="calls-h">
        {SECTION_HEADING}
      </h2>
      {message ? (
        <div className={`calls-msg calls-msg-${message.tone}`} role={message.tone === "error" ? "alert" : "status"}>
          <p>{message.line}</p>
        </div>
      ) : null}
      {view.kind === "error" ? (
        <p className="calls-note">We couldn&apos;t load this just now. Try again in a minute.</p>
      ) : view.kind === "none" ? (
        <>
          <p className="np-body calls-note">{SECTION_INTRO}</p>
          {view.phoneOnRecord ? (
            <form action={provisionAction}>
              <button type="submit" className="np-btn np-btn-primary">
                {PROVISION_BUTTON}
              </button>
            </form>
          ) : (
            <p className="calls-note">{OWNER_MESSAGES.no_phone}</p>
          )}
        </>
      ) : (
        <Ready view={view} timeZone={timeZone} callerIdAction={callerIdAction} recordingOnAction={recordingOnAction} recordingOffAction={recordingOffAction} />
      )}
    </section>
  );
}

function NumberBlock({ number }: { number: TrackingNumberRow }) {
  return (
    <>
      <p className="calls-note">{NUMBER_LABEL}</p>
      <p className="calls-number">{displayPhone(number.e164)}</p>
      <p className="calls-note">
        {FORWARDS_LABEL} {displayPhone(number.forwardTo)}. {SITE_LINE}
      </p>
    </>
  );
}

function Ready({
  view,
  timeZone,
  callerIdAction,
  recordingOnAction,
  recordingOffAction,
}: {
  view: Extract<OwnerCallView, { kind: "ready" }>;
  timeZone: string;
  callerIdAction: Action;
  recordingOnAction: Action;
  recordingOffAction: Action;
}) {
  const n = view.number;
  const f = view.filter;
  return (
    <>
      <NumberBlock number={n} />
      <form action={callerIdAction}>
        <fieldset>
          <legend>{CALLER_ID_LEGEND}</legend>
          {CALLER_ID_MODES.map((mode) => (
            <label key={mode} className="calls-radio">
              <input type="radio" name="mode" value={mode} defaultChecked={n.callerIdMode === mode} />
              <span>{CALLER_ID_LABELS[mode]}</span>
            </label>
          ))}
        </fieldset>
        <button type="submit" className="np-btn np-btn-secondary">
          {CALLER_ID_SAVE}
        </button>
      </form>

      <h3>{RECORDING_HEADING}</h3>
      {n.recordingEnabled ? (
        <form action={recordingOffAction}>
          <p className="calls-note">{RECORDING_ON_LINE}</p>
          <p className="calls-statement">&ldquo;{view.notice}&rdquo;</p>
          <button type="submit" className="np-btn np-btn-secondary">
            {RECORDING_OFF_BUTTON}
          </button>
        </form>
      ) : (
        <form action={recordingOnAction}>
          <p className="calls-note">{RECORDING_OFF_LINE}</p>
          <p className="calls-statement">{view.statement}</p>
          <label className="calls-agree">
            <input type="checkbox" name="agree" value="yes" required />
            <span>{RECORDING_AGREE_LABEL}</span>
          </label>
          <button type="submit" className="np-btn np-btn-secondary">
            {RECORDING_ON_BUTTON}
          </button>
        </form>
      )}

      <h3>{LOG_HEADING}</h3>
      <form method="get" action="/account#calls" className="calls-filter">
        <label>
          {LOG_FROM}
          <input type="date" name="c_from" defaultValue={f.from ?? ""} />
        </label>
        <label>
          {LOG_TO}
          <input type="date" name="c_to" defaultValue={f.to ?? ""} />
        </label>
        <label>
          {LOG_SOURCE}
          <select name="c_source" defaultValue={f.source ?? ""}>
            <option value="">All</option>
            <option value="site">{SOURCE_LABELS.site}</option>
            <option value="gbp">{SOURCE_LABELS.gbp}</option>
          </select>
        </label>
        <button type="submit" className="np-btn np-btn-secondary">
          {LOG_FILTER}
        </button>
      </form>
      <CallLogTable rows={view.calls} timeZone={timeZone} />
      {view.totalInRange > view.calls.length ? <p className="calls-note">{LOG_TRUNCATED}</p> : null}
      <p>
        <a href={`/account/calls/csv${filterQuery(f)}`}>{LOG_CSV}</a>
      </p>
    </>
  );
}

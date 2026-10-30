import type { ReactElement } from "react";
import type { OwnerCommandView } from "@/app/_lib/command-service/calls";
import {
  CALL_BOOK_BUTTON,
  CALL_CANCEL_BUTTON,
  CALL_HEADING,
  CALL_INTRO,
  CALL_LEAD_NOTE,
  CALL_MESSAGES,
  CALL_MOVE_BUTTON,
  CALL_MOVE_LABEL,
  CALL_NONE_OPEN,
  CALL_TIMES_NOTE,
  CONTACT_HEADING,
  callBookedLine,
  callTimeLabel,
  CONTACT_LINE,
} from "@/app/_lib/command-service/copy";

type Action = (formData: FormData) => Promise<void>;

/** The line for `?call=`, from fixed copy only. */
export function callMessage(value: string | undefined): { readonly tone: "ok" | "error"; readonly line: string } | undefined {
  if (value === undefined || !(value in CALL_MESSAGES)) return undefined;
  return { tone: value === "booked" || value === "moved" || value === "canceled" ? "ok" : "error", line: CALL_MESSAGES[value]! };
}

export const COMMAND_CSS = `
.cmd-own{margin:24px 0}
.cmd-own .np-eyebrow{margin:0 0 4px;color:var(--np-accent)}
.cmd-own .np-h2{margin:0 0 8px}
.cmd-own .np-h3{margin:22px 0 8px;font-size:var(--np-h3)}
.cmd-contact{margin:0 0 4px;overflow-wrap:anywhere}
.cmd-contact a{font-weight:800}
.cmd-note{margin:0 0 12px;font-size:14px;color:var(--np-ink-muted)}
.cmd-msg{margin:0 0 14px;padding:10px 12px;border-radius:var(--np-radius-s);border:1px solid var(--np-line)}
.cmd-msg p{margin:0}
.cmd-msg-ok{border-color:var(--np-accent)}
.cmd-msg-error{border-color:var(--np-danger)}
.cmd-empty{margin:0 0 14px;padding:12px 14px;border:1px dashed var(--np-edge);border-radius:var(--np-radius-s)}
.cmd-booked{margin:0 0 14px;padding:12px 14px;border:1px solid var(--np-accent);border-radius:var(--np-radius-s);font-weight:800}
.cmd-times{border:0;margin:0 0 12px;padding:0;display:grid;grid-template-columns:minmax(0,1fr);gap:8px;min-width:0}
.cmd-times legend{font-weight:800;padding:0;margin:0 0 6px}
.cmd-time{display:grid;grid-template-columns:auto 1fr;gap:10px;align-items:center;min-height:44px;padding:8px 12px;border:1px solid var(--np-line);border-radius:var(--np-radius-s);cursor:pointer}
.cmd-time input{width:20px;height:20px;margin:0;accent-color:var(--np-accent)}
.cmd-actions{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.cmd-actions form{margin:0}
.cmd-own button{min-height:44px}
.cmd-landings{list-style:none;margin:0 0 8px;padding:0;display:grid;gap:8px}
.cmd-landings li{display:grid;gap:2px;padding:10px 12px;border:1px solid var(--np-line);border-radius:var(--np-radius-s)}
.cmd-path{font-size:14px;color:var(--np-ink-muted);overflow-wrap:anywhere}
@media (min-width:900px){.cmd-times{grid-template-columns:repeat(2,minmax(0,1fr))}}
`;

function TimeChoices({ open, timeZone, legend, name }: { open: Extract<OwnerCommandView, { kind: "ready" }>["open"]; timeZone: string; legend: string; name: string }) {
  return (
    <fieldset className="cmd-times">
      <legend>{legend}</legend>
      {open.map((slot, i) => (
        <label className="cmd-time" key={slot.id}>
          <input type="radio" name={name} value={slot.id} required defaultChecked={i === 0} />
          <span>
            {callTimeLabel(slot.startsAt, timeZone)}, {slot.minutes} min
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/**
 * Issue #70: the named contact and the quarterly call, Command only. Plain
 * HTML forms posting to server actions: no booking widget, no script and no
 * embed from any other host loads here.
 */
export function CommandServiceSection({
  view,
  timeZone,
  bookAction,
  moveAction,
  cancelAction,
  message,
}: {
  view: OwnerCommandView | null;
  timeZone: string;
  bookAction: Action;
  moveAction: Action;
  cancelAction: Action;
  message?: ReturnType<typeof callMessage>;
}): ReactElement | null {
  if (view === null || view.kind === "hidden") return null;
  return (
    <section className="cmd-own np-card" id="command" aria-labelledby="command-h">
      <style>{COMMAND_CSS}</style>
      <p className="np-eyebrow">Command plan</p>
      <h2 className="np-h2" id="command-h">
        {CONTACT_HEADING}
      </h2>
      {view.kind === "error" ? (
        <p className="cmd-empty">We couldn&apos;t load this just now. Try again in a minute.</p>
      ) : (
        <>
          <p className="np-body cmd-contact">
            <a href={`mailto:${view.contact}`}>{view.contact}</a>
          </p>
          <p className="cmd-note">{CONTACT_LINE}</p>

          {view.landings.length > 0 ? (
            <>
              <h3 className="np-h3">Your ad landing pages</h3>
              <p className="cmd-note">These pages are on your site for your ads. They are not in your menu and search engines are asked not to list them.</p>
              <ul className="cmd-landings">
                {view.landings.map((l) => (
                  <li key={l.path}>
                    <strong>
                      {l.serviceName} in {l.areaName}
                    </strong>
                    <span className="cmd-path">{l.path}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : null}

          <h3 className="np-h3" id="call">
            {CALL_HEADING}
          </h3>
          {message ? (
            <div className={`cmd-msg cmd-msg-${message.tone}`} role={message.tone === "error" ? "alert" : "status"}>
              <p>{message.line}</p>
            </div>
          ) : null}
          <p className="np-body cmd-note">{CALL_INTRO}</p>
          <p className="cmd-note">
            {CALL_TIMES_NOTE} {CALL_LEAD_NOTE}
          </p>

          {view.booking ? (
            <>
              <p className="cmd-booked">{callBookedLine(callTimeLabel(view.booking.startsAt, timeZone), view.booking.minutes)}</p>
              {view.open.length > 0 ? (
                <form action={moveAction}>
                  <input type="hidden" name="booking" value={view.booking.id} />
                  <TimeChoices open={view.open} timeZone={timeZone} legend={CALL_MOVE_LABEL} name="slot" />
                  <div className="cmd-actions">
                    <button type="submit" className="np-btn np-btn-primary">
                      {CALL_MOVE_BUTTON}
                    </button>
                  </div>
                </form>
              ) : null}
              <div className="cmd-actions" style={{ marginTop: 10 }}>
                <form action={cancelAction}>
                  <input type="hidden" name="booking" value={view.booking.id} />
                  <button type="submit" className="np-btn np-btn-ghost">
                    {CALL_CANCEL_BUTTON}
                  </button>
                </form>
              </div>
            </>
          ) : view.open.length === 0 ? (
            <p className="cmd-empty">{CALL_NONE_OPEN}</p>
          ) : (
            <form action={bookAction}>
              <TimeChoices open={view.open} timeZone={timeZone} legend="Open times" name="slot" />
              <div className="cmd-actions">
                <button type="submit" className="np-btn np-btn-primary">
                  {CALL_BOOK_BUTTON}
                </button>
              </div>
            </form>
          )}
        </>
      )}
    </section>
  );
}

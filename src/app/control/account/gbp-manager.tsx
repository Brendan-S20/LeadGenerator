import type { ReactElement } from "react";
import { GBP_CONNECT_CLASSES, GBP_CONSENT_WORDING } from "@/app/_lib/gbp/consent";
import {
  GOOGLE_ADD_MANAGER_HELP_URL,
  GOOGLE_PROFILE_URL,
  MANAGER_CANCEL_BUTTON,
  MANAGER_CLASSES_LEAD,
  MANAGER_DECLINED_LINE,
  MANAGER_EMAIL_LABEL,
  MANAGER_FREE_LINE,
  MANAGER_HEADING,
  MANAGER_HELD_LINE,
  MANAGER_HELP_LINK,
  MANAGER_MESSAGES,
  MANAGER_OPEN_GOOGLE,
  MANAGER_OWNERSHIP_LINE,
  MANAGER_REMOVE_BUTTON,
  MANAGER_REMOVE_NOTE,
  MANAGER_SECOND_HEADING,
  MANAGER_SECOND_LINE,
  MANAGER_SENT_BUTTON,
  MANAGER_STATUS_LINE,
  MANAGER_STEPS,
  MANAGER_STEPS_INTRO,
  MANAGER_UNACCEPTED_LINE,
  MANAGER_UNAVAILABLE_LINE,
} from "@/app/_lib/gbp/manager-copy";
import type { OwnerManagerView } from "@/app/_lib/gbp/views";

type Action = (formData: FormData) => Promise<void>;

/** The line for `?gbp=`, from fixed copy only. */
export function gbpMessage(value: string | undefined): { readonly tone: "ok" | "error"; readonly line: string } | undefined {
  if (value === undefined || !(value in MANAGER_MESSAGES)) return undefined;
  return { tone: value === "sent" || value === "removed" ? "ok" : "error", line: MANAGER_MESSAGES[value]! };
}

export const GBP_MANAGER_CSS = `
.gbp-own{margin:24px 0}
.gbp-own .np-h2{margin:0 0 8px}
.gbp-note{margin:0 0 12px;font-size:14px;color:var(--np-ink-muted)}
.gbp-msg{margin:0 0 14px;padding:10px 12px;border-radius:var(--np-radius-s);border:1px solid var(--np-line)}
.gbp-msg p{margin:0}
.gbp-msg-ok{border-color:var(--np-accent)}
.gbp-msg-error{border-color:var(--np-danger)}
.gbp-status{margin:0 0 12px;font-weight:800}
.gbp-steps{margin:0 0 14px;padding-left:22px}
.gbp-steps li{margin:0 0 8px}
.gbp-email{display:block;margin:6px 0 0;padding:10px 12px;border:1px solid var(--np-line);border-radius:var(--np-radius-s);font-size:15px;word-break:break-all;user-select:all}
.gbp-links{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin:0 0 16px}
.gbp-links a{min-height:44px;display:inline-flex;align-items:center}
.gbp-own fieldset{margin:0 0 12px;padding:0;border:0}
.gbp-own legend{font-weight:800;margin:0 0 8px;padding:0}
.gbp-class{display:grid !important;grid-template-columns:auto 1fr;gap:10px;align-items:start;margin:0 0 10px;padding:12px 14px;border:1px solid var(--np-line);border-radius:var(--np-radius-s);font-weight:400}
.gbp-class input{width:20px;height:20px;margin:2px 0 0}
.gbp-own button{min-height:44px}
.gbp-own form .np-btn{padding:10px 22px;text-align:center}
.gbp-own form{margin:0 0 14px}
`;

/**
 * PRD 5.2 consent moment one, the manager model (finding 4 on PR #147,
 * INV-5): the owner invites CustomerReady as Manager from Google's own
 * screen, then tells us here. Not rendered while `GBP_ENABLED` is false.
 * `location={2}` is location 2's own section (issue #474); its forms say so.
 */
export function GbpManagerSection({
  view,
  sentAction,
  removeAction,
  message,
  location = 1,
}: {
  view: OwnerManagerView | null;
  sentAction: Action;
  removeAction: Action;
  message?: ReturnType<typeof gbpMessage>;
  location?: 1 | 2;
}): ReactElement | null {
  if (view === null) return null;
  // The plan refusal comes from the address bar, so it shows only while the plan does refuse.
  const refusal = message?.line === MANAGER_MESSAGES.plan;
  const shown = refusal && !("planRefused" in view && view.planRefused) ? undefined : message;
  if (view.kind === "hidden" && !(refusal && shown)) return null;
  return (
    <section className="gbp-own np-card" id={location === 1 ? "gbp" : "gbp-2"} aria-labelledby={location === 1 ? "gbp-h" : "gbp-2-h"}>
      <style>{GBP_MANAGER_CSS}</style>
      <h2 className="np-h2" id={location === 1 ? "gbp-h" : "gbp-2-h"}>
        {location === 1 ? MANAGER_HEADING : MANAGER_SECOND_HEADING}
      </h2>
      {shown ? (
        <div className={`gbp-msg gbp-msg-${shown.tone}`} role={shown.tone === "error" ? "alert" : "status"}>
          <p>{shown.line}</p>
        </div>
      ) : null}
      {view.kind === "hidden" ? null : location === 1 ? (
        <>
          <p className="np-body">{MANAGER_OWNERSHIP_LINE}</p>
          <p className="gbp-note">{MANAGER_FREE_LINE}</p>
        </>
      ) : (
        <p className="np-body">{MANAGER_SECOND_LINE}</p>
      )}
      {view.kind === "unavailable" ? <p className="gbp-note">{MANAGER_UNAVAILABLE_LINE}</p> : null}
      {view.kind === "ready" ? <Body view={view} location={location} sentAction={sentAction} removeAction={removeAction} /> : null}
    </section>
  );
}

function Body({ view, location, sentAction, removeAction }: { view: Extract<OwnerManagerView, { kind: "ready" }>; location: 1 | 2; sentAction: Action; removeAction: Action }) {
  const { status } = view;
  const which = <input type="hidden" name="location" value={location} />;
  const removedLine = view.unaccepted ? MANAGER_UNACCEPTED_LINE[view.unaccepted] : MANAGER_STATUS_LINE.removed;
  if (status === "invited" || status === "pending" || status === "accepted") {
    return (
      <>
        <p className="gbp-status" role="status">
          {view.onHold && status !== "accepted" ? MANAGER_HELD_LINE[status] : MANAGER_STATUS_LINE[status]}
        </p>
        <form action={removeAction}>
          {which}
          <p className="gbp-note">{MANAGER_REMOVE_NOTE}</p>
          <button type="submit" className="np-btn np-btn-ghost">
            {status === "accepted" ? MANAGER_REMOVE_BUTTON : MANAGER_CANCEL_BUTTON}
          </button>
        </form>
      </>
    );
  }
  if (status === "removed" && !view.canConnect) {
    return (
      <p className="gbp-status" role="status">
        {removedLine}
      </p>
    );
  }
  if (status === "removing") {
    return (
      <p className="gbp-status" role="status">
        {MANAGER_STATUS_LINE.removing}
      </p>
    );
  }
  return (
    <>
      {status === "removed" ? <p className="gbp-status">{removedLine}</p> : null}
      {status === "declined" && view.declineReason ? (
        <p className="gbp-status" role="alert">
          {MANAGER_DECLINED_LINE[view.declineReason]}
        </p>
      ) : null}
      <p className="np-body">{MANAGER_STEPS_INTRO}</p>
      <ol className="gbp-steps">
        {MANAGER_STEPS.map((step, i) =>
          step.includes("{email}") ? (
            <li key={i}>
              {step.replace("{email}", "").trim()}
              <code className="gbp-email" aria-label={MANAGER_EMAIL_LABEL}>
                {view.inviteEmail}
              </code>
            </li>
          ) : (
            <li key={i}>{step}</li>
          ),
        )}
      </ol>
      <p className="gbp-links">
        <a className="np-btn np-btn-ghost" href={GOOGLE_PROFILE_URL} target="_blank" rel="noopener noreferrer">
          {MANAGER_OPEN_GOOGLE}
        </a>
        <a href={GOOGLE_ADD_MANAGER_HELP_URL} target="_blank" rel="noopener noreferrer">
          {MANAGER_HELP_LINK}
        </a>
      </p>
      <form action={sentAction}>
        {which}
        {view.classes?.length === 0 ? null : (
          <fieldset>
            <legend>{MANAGER_CLASSES_LEAD}</legend>
            {(view.classes ?? GBP_CONNECT_CLASSES).map((cls) => (
              <label className="gbp-class" key={cls}>
                <input type="checkbox" name="class" value={cls} />
                <span>{GBP_CONSENT_WORDING[cls]}</span>
              </label>
            ))}
          </fieldset>
        )}
        <button type="submit" className="np-btn np-btn-primary">
          {MANAGER_SENT_BUTTON}
        </button>
      </form>
    </>
  );
}

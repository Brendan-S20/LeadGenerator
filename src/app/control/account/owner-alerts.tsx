import type { ReactElement } from "react";
import type { OwnerAlertsView } from "@/app/_lib/growth-sms/owner";
import { displayPhone, displayTime } from "@/app/_lib/call-tracking/log";
import {
  ALERT_MESSAGES,
  ALERTS_HEADING,
  ALERTS_INTRO,
  ALERTS_SUBHEADING,
  GROWTH_NUMBER_BUTTON,
  GROWTH_NUMBER_INTRO,
  GROWTH_NUMBER_LABEL,
  GROWTH_NUMBER_RINGS,
  MOBILE_LABEL,
  ON_LINE,
  OPT_IN_BUTTON,
  OPT_OUT_BUTTON,
  PENDING_LINE,
  REPLY_AGREE_LABEL,
  REPLY_HEADING,
  REPLY_NEEDS_NUMBER,
  REPLY_OFF_BUTTON,
  REPLY_OFF_LINE,
  REPLY_ON_BUTTON,
  REPLY_ON_LINE,
  STOPPED_BY_TEXT,
} from "@/app/_lib/growth-sms/copy";

type Action = (formData: FormData) => Promise<void>;

const OK = new Set(["on", "off", "provisioned", "exists", "reply_on", "reply_off"]);

/** The line for `?alerts=`, from fixed copy only. */
export function ownerAlertsMessage(value: string | undefined): { readonly tone: "ok" | "error"; readonly line: string } | undefined {
  if (value === undefined || !(value in ALERT_MESSAGES)) return undefined;
  return { tone: OK.has(value) ? "ok" : "error", line: ALERT_MESSAGES[value]! };
}

export const OWNER_ALERTS_CSS = `
.alerts-own{margin:24px 0}
.alerts-own .np-h2{margin:0 0 8px}
.alerts-own h3{margin:20px 0 8px;font-size:18px}
.alerts-note{margin:0 0 12px;font-size:14px;color:var(--np-ink-muted)}
.alerts-msg{margin:0 0 14px;padding:10px 12px;border-radius:var(--np-radius-s);border:1px solid var(--np-line)}
.alerts-msg p{margin:0}
.alerts-msg-ok{border-color:var(--np-accent)}
.alerts-msg-error{border-color:var(--np-danger)}
.alerts-number{margin:0 0 4px;font-size:24px;font-weight:800;letter-spacing:-.01em}
.alerts-field{display:grid;gap:6px;margin:0 0 12px;max-width:320px}
.alerts-field label{font-weight:800}
.alerts-field input{min-height:44px}
.alerts-agree{display:grid;grid-template-columns:auto 1fr;gap:10px;align-items:start;margin:0 0 12px;padding:12px 14px;border:1px solid var(--np-line);border-radius:var(--np-radius-s)}
.alerts-agree input{width:20px;height:20px;margin:2px 0 0}
.alerts-own button,.alerts-own .np-btn{min-height:44px}
.alerts-own form{margin:0 0 14px}
.alerts-quote{margin:0 0 12px;padding:12px 14px;border:1px solid var(--np-line);border-radius:var(--np-radius-s)}
`;

/**
 * Issue #68: text alerts in /account, Growth and Command. The opt in is a
 * mobile number and an unticked box carrying the exact words stored as the
 * consent. A Growth owner also gets the plan's one tracking number here;
 * Command manages its number in the call tracking section. Not rendered
 * while GROWTH_SMS_ALERTS_LIVE is false or for any other plan.
 */
export function OwnerAlertsSection({
  view,
  timeZone,
  onAction,
  offAction,
  numberAction,
  replyOnAction,
  replyOffAction,
  message,
}: {
  view: OwnerAlertsView | null;
  timeZone: string;
  onAction: Action;
  offAction: Action;
  numberAction: Action;
  replyOnAction: Action;
  replyOffAction: Action;
  message?: ReturnType<typeof ownerAlertsMessage>;
}): ReactElement | null {
  if (view === null || view.kind === "hidden") return null;
  return (
    <section className="alerts-own np-card" id="alerts" aria-labelledby="alerts-h">
      <style>{OWNER_ALERTS_CSS}</style>
      <h2 className="np-h2" id="alerts-h">
        {ALERTS_HEADING}
      </h2>
      {message ? (
        <div className={`alerts-msg alerts-msg-${message.tone}`} role={message.tone === "error" ? "alert" : "status"}>
          <p>{message.line}</p>
        </div>
      ) : null}
      {view.kind === "error" ? (
        <p className="alerts-note">We couldn&apos;t load this just now. Try again in a minute.</p>
      ) : (
        <Ready view={view} timeZone={timeZone} onAction={onAction} offAction={offAction} numberAction={numberAction} replyOnAction={replyOnAction} replyOffAction={replyOffAction} />
      )}
    </section>
  );
}

function Ready({
  view,
  timeZone,
  onAction,
  offAction,
  numberAction,
  replyOnAction,
  replyOffAction,
}: {
  view: Extract<OwnerAlertsView, { kind: "ready" }>;
  timeZone: string;
  onAction: Action;
  offAction: Action;
  numberAction: Action;
  replyOnAction: Action;
  replyOffAction: Action;
}) {
  const s = view.setting;
  const on = s !== null && s.enabled;
  return (
    <>
      {view.growthNumber ? (
        view.growthNumber.number ? (
          <>
            <p className="alerts-note">{GROWTH_NUMBER_LABEL}</p>
            <p className="alerts-number">{displayPhone(view.growthNumber.number.e164)}</p>
            <p className="alerts-note">
              {GROWTH_NUMBER_RINGS} {displayPhone(view.growthNumber.number.forwardTo)}.
            </p>
          </>
        ) : (
          <>
            <p className="np-body alerts-note">{GROWTH_NUMBER_INTRO}</p>
            {view.growthNumber.phoneOnRecord ? (
              <form action={numberAction}>
                <button type="submit" className="np-btn np-btn-secondary">
                  {GROWTH_NUMBER_BUTTON}
                </button>
              </form>
            ) : (
              <p className="alerts-note">{ALERT_MESSAGES.no_phone}</p>
            )}
          </>
        )
      ) : null}

      {view.growthNumber ? <h3>{ALERTS_SUBHEADING}</h3> : null}
      {on ? (
        <form action={offAction}>
          <p className="np-body">
            {ON_LINE} <strong>{displayPhone(s.mobile)}</strong>. On since {displayTime(s.consentedAt, timeZone)}.
          </p>
          {view.platformReady ? null : <p className="alerts-note">{PENDING_LINE}</p>}
          <button type="submit" className="np-btn np-btn-secondary">
            {OPT_OUT_BUTTON}
          </button>
        </form>
      ) : (
        <form action={onAction}>
          <p className="np-body alerts-note">{ALERTS_INTRO}</p>
          {s?.stopVia === "sms_stop" ? <p className="alerts-note">{STOPPED_BY_TEXT}</p> : null}
          <div className="alerts-field">
            <label htmlFor="alerts-mobile">{MOBILE_LABEL}</label>
            <input
              id="alerts-mobile"
              name="mobile"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              required
              className="np-input"
              defaultValue={s ? displayPhone(s.mobile) : view.suggestedMobile ? displayPhone(view.suggestedMobile) : ""}
            />
          </div>
          <label className="alerts-agree">
            <input type="checkbox" name="agree" value="yes" required />
            <span>{view.statement}</span>
          </label>
          <button type="submit" className="np-btn np-btn-primary">
            {OPT_IN_BUTTON}
          </button>
        </form>
      )}

      <h3>{REPLY_HEADING}</h3>
      <ReplyBlock view={view} onAction={replyOnAction} offAction={replyOffAction} />
    </>
  );
}

/**
 * The missed-call reply, its own consent (`sms_instant_reply`): the reply
 * goes out in the business's name, so the owner turns it on here with its
 * own unticked box, and can turn it off.
 */
function ReplyBlock({ view, onAction, offAction }: { view: Extract<OwnerAlertsView, { kind: "ready" }>; onAction: Action; offAction: Action }) {
  const r = view.reply;
  if (r.setting?.enabled) {
    return (
      <form action={offAction}>
        <p className="np-body">{REPLY_ON_LINE}</p>
        <p className="alerts-quote">{r.statement ? quoted(r.statement) : null}</p>
        <button type="submit" className="np-btn np-btn-secondary">
          {REPLY_OFF_BUTTON}
        </button>
      </form>
    );
  }
  if (r.statement === null) return <p className="alerts-note">{REPLY_NEEDS_NUMBER}</p>;
  return (
    <form action={onAction}>
      <p className="alerts-note">{REPLY_OFF_LINE}</p>
      <p className="alerts-quote">{r.statement}</p>
      <label className="alerts-agree">
        <input type="checkbox" name="agree" value="yes" required />
        <span>{REPLY_AGREE_LABEL}</span>
      </label>
      <button type="submit" className="np-btn np-btn-secondary">
        {REPLY_ON_BUTTON}
      </button>
    </form>
  );
}

/** The reply text inside the stored statement, for the "on" view. */
function quoted(statement: string): string {
  const m = /"([^"]+)"/.exec(statement);
  return m?.[1] ?? statement;
}

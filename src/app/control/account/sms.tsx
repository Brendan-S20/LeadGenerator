import type { ReactElement } from "react";
import type { OwnerSmsView, SmsThread } from "@/app/_lib/sms/owner";
import {
  INBOX_EMPTY,
  INBOX_HEADING,
  OWNER_MESSAGES,
  REGISTRATION_LABELS,
  REPLY_LABEL,
  REPLY_SEND,
  SECTION_HEADING,
  SECTION_INTRO,
  TEMPLATE_HEADING,
  TEMPLATE_NOTE,
  TEMPLATE_OFF,
  TEMPLATE_SAVE,
  USAGE_HEADING,
  usageNotice,
} from "@/app/_lib/sms/copy";
import { displayPhone, displayTime } from "@/app/_lib/call-tracking/log";

type Action = (formData: FormData) => Promise<void>;

/** The line for `?texts=`, from fixed copy only. */
export function smsMessage(value: string | undefined): { readonly tone: "ok" | "error"; readonly line: string } | undefined {
  if (value === undefined || !(value in OWNER_MESSAGES)) return undefined;
  return { tone: ["sent", "template_saved", "template_off"].includes(value) ? "ok" : "error", line: OWNER_MESSAGES[value]! };
}

export const SMS_CSS = `
.sms-own{margin:24px 0}
.sms-own .np-h2{margin:0 0 8px}
.sms-own h3{margin:20px 0 8px;font-size:18px}
.sms-note{margin:0 0 12px;font-size:14px;color:var(--np-ink-muted)}
.sms-msg{margin:0 0 14px;padding:10px 12px;border-radius:var(--np-radius-s);border:1px solid var(--np-line)}
.sms-msg p{margin:0}
.sms-msg-ok{border-color:var(--np-accent)}
.sms-msg-error{border-color:var(--np-danger)}
.sms-own textarea{width:100%;box-sizing:border-box;min-height:88px;font:inherit;padding:10px;border:1px solid var(--np-line);border-radius:var(--np-radius-s)}
.sms-own button{min-height:44px}
.sms-own form{margin:0 0 14px}
.sms-actions{display:flex;flex-wrap:wrap;gap:12px}
.sms-thread{border:1px solid var(--np-line);border-radius:var(--np-radius-s);padding:12px 14px;margin:0 0 14px}
.sms-thread h4{margin:0 0 8px;font-size:16px}
.sms-bubbles{list-style:none;margin:0 0 10px;padding:0;display:grid;gap:8px}
.sms-bubble{max-width:85%;padding:8px 12px;border-radius:12px;border:1px solid var(--np-line);overflow-wrap:anywhere}
.sms-in{justify-self:start}
.sms-out{justify-self:end;border-color:var(--np-accent)}
.sms-time{display:block;font-size:12px;color:var(--np-ink-muted);margin-top:4px}
.sms-usage{margin:0 0 12px;padding:0 0 0 18px}
`;

export function ThreadView({ thread, timeZone }: { thread: SmsThread; timeZone: string }): ReactElement {
  return (
    <ul className="sms-bubbles">
      {thread.messages.map((m) => (
        <li key={m.id} className={`sms-bubble ${m.direction === "inbound" ? "sms-in" : "sms-out"}`}>
          {m.body}
          <span className="sms-time">{displayTime(m.at, timeZone)}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Issue #12 / #68: texting in /account, Growth and Command. Plain forms posting to
 * server actions. Not rendered while SMS_TEXT_BACK_LIVE is false or for any
 * other plan.
 */
export function SmsSection({
  view,
  timeZone,
  replyAction,
  templateAction,
  templateOffAction,
  message,
}: {
  view: OwnerSmsView | null;
  timeZone: string;
  replyAction: Action;
  templateAction: Action;
  templateOffAction: Action;
  message?: ReturnType<typeof smsMessage>;
}): ReactElement | null {
  if (view === null || view.kind === "hidden") return null;
  return (
    <section className="sms-own np-card" id="texts" aria-labelledby="texts-h">
      <style>{SMS_CSS}</style>
      <h2 className="np-h2" id="texts-h">
        {SECTION_HEADING}
      </h2>
      {message ? (
        <div className={`sms-msg sms-msg-${message.tone}`} role={message.tone === "error" ? "alert" : "status"}>
          <p>{message.line}</p>
        </div>
      ) : null}
      {view.kind === "error" ? (
        <p className="sms-note">We couldn&apos;t load this just now. Try again in a minute.</p>
      ) : (
        <>
          <p className="np-body sms-note">{SECTION_INTRO}</p>
          <p className="sms-note">{REGISTRATION_LABELS[view.account?.registrationStatus ?? "not_started"]}</p>
          {view.hasNumber ? null : <p className="sms-note">{OWNER_MESSAGES.no_number}</p>}

          {view.notices.map((n) => (
            <div key={n.id} className="sms-msg" role="status">
              <p>{usageNotice(n.resource, n.count, n.baseline)}</p>
            </div>
          ))}
          <h3>{USAGE_HEADING}</h3>
          <ul className="sms-usage">
            <li>
              Texts: {view.usage.texts.toLocaleString("en-US")} of {view.usage.textsIncluded.toLocaleString("en-US")} included
            </li>
            <li>
              Call minutes: {view.usage.callMinutes.toLocaleString("en-US")} of {view.usage.minutesIncluded.toLocaleString("en-US")} included
            </li>
          </ul>

          {view.account && view.account.closedAt === null ? (
            <>
              <h3>{TEMPLATE_HEADING}</h3>
              <form action={templateAction}>
                <p className="sms-note">{TEMPLATE_NOTE}</p>
                <label className="sms-note" htmlFor="sms-template">
                  {TEMPLATE_HEADING}
                </label>
                <textarea id="sms-template" name="template" maxLength={320} required defaultValue={view.account.textBackTemplate ?? view.suggested} />
                <div className="sms-actions">
                  <button type="submit" className="np-btn np-btn-primary">
                    {TEMPLATE_SAVE}
                  </button>
                </div>
              </form>
              {view.account.textBackTemplate !== null ? (
                <form action={templateOffAction}>
                  <button type="submit" className="np-btn np-btn-secondary">
                    {TEMPLATE_OFF}
                  </button>
                </form>
              ) : null}
            </>
          ) : null}

          <h3>{INBOX_HEADING}</h3>
          {view.threads.length === 0 ? <p className="sms-note">{INBOX_EMPTY}</p> : null}
          {view.threads.map((t) => (
            <div className="sms-thread" key={t.counterpart}>
              <h4>{displayPhone(t.counterpart)}</h4>
              <ThreadView thread={t} timeZone={timeZone} />
              {t.optedOut ? (
                <p className="sms-note">{OWNER_MESSAGES.suppressed}</p>
              ) : (
                <form action={replyAction}>
                  <input type="hidden" name="to" value={t.counterpart} />
                  <label className="sms-note" htmlFor={`reply-${t.counterpart}`}>
                    {REPLY_LABEL}
                  </label>
                  <textarea id={`reply-${t.counterpart}`} name="body" maxLength={1600} required />
                  <button type="submit" className="np-btn np-btn-secondary">
                    {REPLY_SEND}
                  </button>
                </form>
              )}
            </div>
          ))}
        </>
      )}
    </section>
  );
}

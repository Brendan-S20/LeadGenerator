import type { ReactElement } from "react";
import type { OwnerReplyItem, OwnerReplyView } from "@/app/_lib/review-replies/owner";
import { REPLY_MAX_CHARS } from "@/lib/reviews/draft-rules";
import {
  REPLY_CONSENT_OFF_LINE,
  REPLY_EMPTY_LINE,
  REPLY_ERROR_LINE,
  REPLY_HEALTH_LINE,
  REPLY_INTRO,
  REPLY_LAPSED_LINE,
  REPLY_NOT_CONNECTED_LINE,
  REPLY_RULE_LABELS,
  REPLY_RULES_LINE,
  REPLY_SECTION_TITLE,
  REPLY_TURN_OFF_LINE,
  REPLY_UNAVAILABLE_LINE,
  REPLY_UNCONFIRMED_LINE,
} from "@/app/_lib/review-replies/copy";

/**
 * Issue #69: the owner's review replies in /account. Command only, behind
 * REVIEW_REPLIES_LIVE (false: nothing renders). Each pending reply is one
 * form: the owner edits the text, then saves it or approves it. Approve sends
 * the text on screen, so the approved words are the words the owner saw.
 * Skip is its own form. No control here can post without the Approve button.
 */

type Action = (formData: FormData) => Promise<void>;

export const REPLY_CSS = `
.replies-own{margin:24px 0}
.replies-own .np-eyebrow{margin:0 0 4px;color:var(--np-accent)}
.replies-own .np-h2{margin:0 0 8px}
.replies-own .np-h3{margin:20px 0 10px;font-size:var(--np-h3)}
.rp-intro{margin:0 0 8px}
.rp-rules{margin:0 0 14px;font-size:14px;color:var(--np-ink-muted)}
.rp-msg{margin:0 0 14px;padding:10px 12px;border-radius:var(--np-radius-s);border:1px solid var(--np-line)}
.rp-msg p{margin:0}
.rp-msg-ok{border-color:var(--np-accent)}
.rp-msg-error{border-color:var(--np-danger)}
.rp-empty{margin:0 0 14px;padding:12px 14px;border:1px dashed var(--np-edge);border-radius:var(--np-radius-s)}
.rp-list{list-style:none;margin:0 0 8px;padding:0;display:grid;gap:12px}
.rp-item{border:1px solid var(--np-line);border-radius:var(--np-radius-s);padding:12px;display:grid;gap:10px;min-width:0}
.rp-review{margin:0;display:grid;gap:4px;min-width:0}
.rp-who{font-weight:800}
.rp-meta{font-size:14px;color:var(--np-ink-muted)}
.rp-comment{margin:0;overflow-wrap:anywhere;white-space:pre-line}
.rp-form{display:grid;gap:10px;min-width:0}
.rp-form label{display:grid;gap:6px;font-weight:800;font-size:14px}
.rp-form textarea{font:inherit;font-weight:400;min-height:120px;width:100%;box-sizing:border-box;min-width:0;padding:10px;border:1px solid var(--np-edge);border-radius:var(--np-radius-s)}
.rp-status{margin:0;font-size:14px}
.rp-problems{margin:0;padding:10px 12px 10px 28px;border:1px solid var(--np-danger);border-radius:var(--np-radius-s);font-size:14px}
.rp-buttons{display:flex;flex-wrap:wrap;gap:8px}
.rp-buttons button{min-height:44px}
.rp-done{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.rp-done li{border:1px solid var(--np-line);border-radius:var(--np-radius-s);padding:10px 12px;font-size:14px;overflow-wrap:anywhere}
.rp-check{display:grid;grid-template-columns:auto 1fr;gap:10px;align-items:start;font-size:14px;line-height:1.5}
.rp-check input{width:22px;height:22px;margin:2px 0 0}
.rp-consent{display:grid;gap:12px}
.rp-consent button,.rp-off button{justify-self:start;min-height:44px}
.rp-off{margin-top:20px;display:grid;gap:8px;font-size:14px}
`;

function day(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone }).format(new Date(iso));
}

function stars(n: number): string {
  return `${n} of 5 stars`;
}

function Pending({ item, saveAction, approveAction, skipAction, timeZone }: { item: OwnerReplyItem; saveAction: Action; approveAction: Action; skipAction: Action; timeZone: string }) {
  const fieldId = `rp-text-${item.reviewId}`;
  return (
    <li className="rp-item">
      <div className="rp-review">
        <span className="rp-who">{item.reviewer}</span>
        <span className="rp-meta">
          {stars(item.rating)}, {day(item.reviewedAt, timeZone)}
        </span>
        <p className="rp-comment">{item.comment.trim().length > 0 ? item.comment : "No written review. A rating only."}</p>
      </div>
      <form className="rp-form" action={approveAction}>
        <input type="hidden" name="review" value={item.reviewId} />
        <input type="hidden" name="seen" value={item.seen} />
        <label htmlFor={fieldId}>
          <span>Your reply</span>
          <textarea id={fieldId} name="text" defaultValue={item.text} maxLength={REPLY_MAX_CHARS} required />
        </label>
        {item.held === "silent" ? null : item.held ? (
          <p className="rp-status">{item.held === "unconfirmed" ? REPLY_UNCONFIRMED_LINE : REPLY_LAPSED_LINE}</p>
        ) : item.status === "approved" ? (
          <p className="rp-status">Approved. Not posted to Google yet. Change it to approve it again.</p>
        ) : null}
        {item.violations.length > 0 ? (
          <ul className="rp-problems" role="alert">
            {item.violations.map((v) => (
              <li key={`${v.rule}-${v.match}`}>{REPLY_RULE_LABELS[v.rule] ?? "This reply can't be approved as written."}</li>
            ))}
          </ul>
        ) : null}
        <div className="rp-buttons">
          {item.status === "drafted" ? (
            <button type="submit" className="np-btn np-btn-primary">
              Approve
            </button>
          ) : null}
          <button type="submit" formAction={saveAction} className="np-btn np-btn-ghost">
            Save changes
          </button>
        </div>
      </form>
      <form action={skipAction}>
        <input type="hidden" name="review" value={item.reviewId} />
        <button type="submit" className="np-btn np-btn-ghost" aria-label={`Skip the reply to ${item.reviewer}`}>
          Skip, post nothing
        </button>
      </form>
    </li>
  );
}

/** Consent is withdrawable in every state where a grant is live (INV-1). */
function TurnOff({ action }: { action: Action }) {
  return (
    <form action={action} className="rp-off">
      <span>{REPLY_TURN_OFF_LINE}</span>
      <button type="submit" className="np-btn np-btn-ghost">
        Turn off drafted replies
      </button>
    </form>
  );
}

export function ReviewRepliesSection({
  view,
  saveAction,
  approveAction,
  skipAction,
  turnOnAction,
  turnOffAction,
  message,
  timeZone,
}: {
  view: OwnerReplyView | null;
  saveAction: Action;
  approveAction: Action;
  skipAction: Action;
  turnOnAction: Action;
  turnOffAction: Action;
  message?: { tone: "ok" | "error"; line: string };
  timeZone: string;
}): ReactElement | null {
  if (view === null || view.kind === "hidden") return null;
  return (
    <section className="replies-own np-card" id="replies" aria-labelledby="replies-h">
      <style>{REPLY_CSS}</style>
      <p className="np-eyebrow">Your Google reviews</p>
      <h2 className="np-h2" id="replies-h">
        {REPLY_SECTION_TITLE}
      </h2>
      {message ? (
        <div className={`rp-msg rp-msg-${message.tone}`} role={message.tone === "error" ? "alert" : "status"}>
          <p>{message.line}</p>
        </div>
      ) : null}
      {view.kind === "unavailable" && !view.silent ? <p className="rp-empty">{REPLY_UNAVAILABLE_LINE}</p> : null}
      {view.kind === "health" ? <p className="rp-empty">{REPLY_HEALTH_LINE}</p> : null}
      {(view.kind === "unavailable" || view.kind === "health") && view.consentOn ? <TurnOff action={turnOffAction} /> : null}
      {view.kind === "not_connected" ? <p className="rp-empty">{REPLY_NOT_CONNECTED_LINE}</p> : null}
      {view.kind === "error" ? <p className="rp-empty">{REPLY_ERROR_LINE}</p> : null}
      {view.kind === "off" ? (
        <>
          <p className="np-body rp-intro">{REPLY_CONSENT_OFF_LINE}</p>
          <form action={turnOnAction} className="rp-consent">
            <label className="rp-check" htmlFor="rp-consent-box">
              <input type="checkbox" id="rp-consent-box" name="consent" value="yes" required />
              <span>{view.wording}</span>
            </label>
            <button type="submit" className="np-btn np-btn-primary">
              Turn on drafted replies
            </button>
          </form>
        </>
      ) : null}
      {view.kind === "ready" ? (
        <>
          <p className="np-body rp-intro">{REPLY_INTRO}</p>
          <p className="rp-rules">{REPLY_RULES_LINE}</p>
          {view.pending.length === 0 ? (
            <p className="rp-empty">{REPLY_EMPTY_LINE}</p>
          ) : (
            <ul className="rp-list">
              {view.pending.map((item) => (
                <Pending key={item.reviewId} item={item} saveAction={saveAction} approveAction={approveAction} skipAction={skipAction} timeZone={timeZone} />
              ))}
            </ul>
          )}
          {view.done.length > 0 ? (
            <>
              <h3 className="np-h3">Done</h3>
              <ul className="rp-done">
                {view.done.map((item) => (
                  <li key={item.reviewId}>
                    {item.status === "published" && item.publishedAt
                      ? `${item.reviewer}: posted ${day(item.publishedAt, timeZone)}.`
                      : `${item.reviewer}: skipped. Nothing was posted.`}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          <TurnOff action={turnOffAction} />
        </>
      ) : null}
    </section>
  );
}

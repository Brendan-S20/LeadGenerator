import type { ReactElement } from "react";
import type { OwnerReviewView, ReviewCustomerStatus } from "@/app/_lib/review-requests/store";
import { NO_PLACE_ID_LINE, OWNER_STATEMENT, STOPPED_LABEL, STOPPED_TAIL, REVIEW_INTRO, REVIEW_RULES_LINE, UNAVAILABLE_LINE } from "@/app/_lib/review-requests/copy";
import { REVIEW_CSV_MAX_ROWS } from "@/app/_lib/review-requests/csv";
import { REVIEW_CUSTOMER_NAME_MAX, REVIEW_CUSTOMER_EMAIL_MAX } from "@/lib/providers/db/review-customers";

type Action = (formData: FormData) => Promise<void>;

export interface ReviewMessage {
  readonly tone: "ok" | "error";
  readonly lines: readonly string[];
}

const count = (raw: string | undefined) => {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 && n <= 1000 ? n : 0;
};

/** The line for `?reviews=`, from fixed copy only. Counts and line numbers are parsed as integers. */
export function reviewMessage(q: Readonly<Record<string, string | undefined>>): ReviewMessage | undefined {
  const value = q.reviews;
  if (value === "added") {
    const added = count(q.r_added);
    const dup = count(q.r_dup);
    const lines = [added === 1 ? "1 customer added. Their email goes out within the hour." : `${added} customers added. Their emails go out within the hour.`];
    if (dup > 0) lines.push(dup === 1 ? "1 was already on your list, so we left it alone." : `${dup} were already on your list, so we left them alone.`);
    return { tone: "ok", lines };
  }
  if (value === "removed") return { tone: "ok", lines: ["Taken off your list. Nothing was sent."] };
  if (value === "reminder_canceled") return { tone: "ok", lines: ["Reminder canceled. We won't send it."] };
  if (value === "reminder_not_canceled") return { tone: "error", lines: ["That reminder can't be canceled. It has already gone out."] };
  if (value === "unavailable") return { tone: "error", lines: [UNAVAILABLE_LINE] };
  if (value === "statement") return { tone: "error", lines: ["Check the box to confirm these are your real customers. We cannot send without it."] };
  if (value === "invalid") return { tone: "error", lines: ["Enter a name and a full email address, like pat@example.com."] };
  if (value === "empty") return { tone: "error", lines: ["That file has no customers in it. Put a name and an email on each line."] };
  if (value === "full") return { tone: "error", lines: ["Your list is full. It holds 500 customers."] };
  if (value === "not_found") return { tone: "error", lines: ["That customer can't be taken off. Their email has already gone out."] };
  if (value === "too_many") return { tone: "error", lines: [`Upload at most ${REVIEW_CSV_MAX_ROWS} customers at a time.`] };
  if (value === "too_big") return { tone: "error", lines: ["That file is too large. Keep it to a name and an email on each line."] };
  if (value === "lines") {
    const nums = (q.r_lines ?? "")
      .split(",")
      .map(Number)
      .filter((n) => Number.isInteger(n) && n > 0 && n < 100000)
      .slice(0, 5);
    return {
      tone: "error",
      lines: [
        "We didn't add anything from that file. Each line needs a name, a comma, and an email address, and nothing else.",
        ...(nums.length > 0 ? [`Check line${nums.length === 1 ? "" : "s"} ${nums.join(", ")}.`] : []),
      ],
    };
  }
  if (value === "failed") return { tone: "error", lines: ["That didn't save. Try again in a minute."] };
  return undefined;
}

function day(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone }).format(new Date(iso));
}

function statusLine(status: ReviewCustomerStatus, timeZone: string): string {
  switch (status.kind) {
    case "waiting":
      return "Sends within the hour";
    case "expired":
      return "Not sent. It waited more than 30 days for your Google listing or your plan.";
    case "sending":
      return "Sending";
    case "sent":
      return `Sent ${day(status.sentAt, timeZone)}. Reminder ${day(status.reminderDue, timeZone)}.`;
    case "reminder_canceled":
      return `Sent ${day(status.sentAt, timeZone)}. You canceled the reminder.`;
    case "reminded":
      return `Sent ${day(status.sentAt, timeZone)}. Reminder sent ${day(status.remindedAt, timeZone)}.`;
    case "reminder_not_sent":
      return `Sent ${day(status.sentAt, timeZone)}. The reminder did not go out.`;
    case "unsubscribed":
      return "Not sent. This address asked us not to email it, so we won't.";
    case "stopped": {
      const before = [
        status.sentAt ? `Sent ${day(status.sentAt, timeZone)}.` : "Not sent.",
        ...(status.remindedAt ? [`Reminder sent ${day(status.remindedAt, timeZone)}.`] : []),
      ];
      return `${before.join(" ")} ${STOPPED_LABEL[status.reason]} ${STOPPED_TAIL}`;
    }
    case "failed":
      return "Not sent. The send failed and we don't retry it.";
  }
}

export const REVIEW_CSS = `
.reviews-own{margin:24px 0}
.reviews-own .np-eyebrow{margin:0 0 4px;color:var(--np-accent)}
.reviews-own .np-h2{margin:0 0 8px}
.reviews-own .np-h3{margin:20px 0 10px;font-size:var(--np-h3)}
.rv-intro{margin:0 0 8px}
.rv-rules{margin:0 0 14px;font-size:14px;color:var(--np-ink-muted)}
.rv-msg{margin:0 0 14px;padding:10px 12px;border-radius:var(--np-radius-s);border:1px solid var(--np-line)}
.rv-msg p{margin:0}
.rv-msg p+p{margin-top:6px}
.rv-msg-ok{border-color:var(--np-accent)}
.rv-msg-error{border-color:var(--np-danger)}
.rv-empty{margin:0 0 14px;padding:12px 14px;border:1px dashed var(--np-edge);border-radius:var(--np-radius-s)}
.rv-link{margin:0 0 14px;font-size:14px;overflow-wrap:anywhere}
.rv-list{list-style:none;margin:0 0 8px;padding:0;display:grid;gap:8px}
.rv-row{display:grid;grid-template-columns:1fr auto;gap:4px 12px;align-items:center;border:1px solid var(--np-line);border-radius:var(--np-radius-s);padding:10px 12px}
.rv-who{min-width:0}
.rv-name{display:block;font-weight:800}
.rv-email{display:block;font-size:14px;color:var(--np-ink-muted);overflow-wrap:anywhere}
.rv-status{grid-column:1/-1;font-size:14px;margin:0}
.rv-forms{display:grid;grid-template-columns:minmax(0,1fr);gap:16px}
.rv-form{display:grid;gap:10px;min-width:0;border:1px solid var(--np-line);border-radius:var(--np-radius-s);padding:12px}
.rv-form fieldset{border:0;margin:0;padding:0;display:grid;grid-template-columns:minmax(0,1fr);gap:10px;min-width:0}
.rv-form legend{font-weight:800;padding:0;margin:0 0 4px}
.rv-form label.rv-field{display:grid;gap:6px;font-weight:800;font-size:14px}
.rv-form input[type=text],.rv-form input[type=email],.rv-form input[type=file]{min-height:44px;font:inherit;box-sizing:border-box;width:100%;min-width:0}
.rv-check{display:grid;grid-template-columns:auto 1fr;gap:10px;align-items:start;font-size:14px;line-height:1.5}
.rv-check input{width:22px;height:22px;margin:2px 0 0}
.rv-form button{justify-self:start;min-height:44px}
@media (max-width:640px){.rv-row{grid-template-columns:minmax(0,1fr)}.rv-status{order:2}.rv-row form{order:3}.rv-row>span:empty{display:none}}
@media (min-width:900px){.rv-forms{grid-template-columns:repeat(2,minmax(0,1fr))}}
`;

/** The statement box, the same words on both forms; the server stores `OWNER_STATEMENT`, never what the form sends. */
function Statement({ id }: { id: string }): ReactElement {
  return (
    <label className="rv-check" htmlFor={id}>
      <input type="checkbox" id={id} name="statement" value="yes" required />
      <span>{OWNER_STATEMENT}</span>
    </label>
  );
}

export function ReviewRequestsSection({
  view,
  addAction,
  uploadAction,
  removeAction,
  cancelReminderAction,
  message,
  timeZone,
}: {
  view: OwnerReviewView | null;
  addAction: Action;
  uploadAction: Action;
  removeAction: Action;
  cancelReminderAction: Action;
  message?: ReviewMessage;
  timeZone: string;
}): ReactElement | null {
  if (view === null || view.kind === "hidden") return null;
  return (
    <section className="reviews-own np-card" id="reviews" aria-labelledby="reviews-h">
      <p className="np-eyebrow">Your customers</p>
      <h2 className="np-h2" id="reviews-h">
        Ask past customers for a Google review
      </h2>
      {message ? (
        <div className={`rv-msg rv-msg-${message.tone}`} role={message.tone === "error" ? "alert" : "status"}>
          {message.lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      ) : null}
      {view.kind === "unavailable" ? <p className="rv-empty">{UNAVAILABLE_LINE}</p> : null}
      {view.kind === "error" ? <p className="rv-empty">We couldn&apos;t load your customer list just now. Try again in a minute.</p> : null}
      {view.kind === "ready" ? (
        <>
          <p className="np-body rv-intro">{REVIEW_INTRO}</p>
          <p className="rv-rules">{REVIEW_RULES_LINE}</p>
          {view.reviewUrl ? (
            <p className="rv-link">
              Each email links to your Google review form:{" "}
              <a href={view.reviewUrl} target="_blank" rel="noopener noreferrer">
                {view.reviewUrl}
              </a>
            </p>
          ) : (
            <p className="rv-empty">{NO_PLACE_ID_LINE}</p>
          )}

          {view.customers.length > 0 ? (
            <>
              <h3 className="np-h3">
                Your list ({view.customers.length} of {view.max})
              </h3>
              <ul className="rv-list">
                {view.customers.map((c) => (
                  <li className="rv-row" key={c.id}>
                    <span className="rv-who">
                      <span className="rv-name">{c.name}</span>
                      <span className="rv-email">{c.email}</span>
                    </span>
                    {c.removable ? (
                      <form action={removeAction}>
                        <input type="hidden" name="id" value={c.id} />
                        <button type="submit" className="np-btn np-btn-ghost" aria-label={`Take ${c.name} off the list`}>
                          Take off
                        </button>
                      </form>
                    ) : c.reminderCancelable ? (
                      <form action={cancelReminderAction}>
                        <input type="hidden" name="id" value={c.id} />
                        <button type="submit" className="np-btn np-btn-ghost" aria-label={`Cancel the reminder to ${c.name}`}>
                          Cancel reminder
                        </button>
                      </form>
                    ) : (
                      <span />
                    )}
                    <p className="rv-status">{statusLine(c.status, timeZone)}</p>
                  </li>
                ))}
              </ul>
            </>
          ) : null}

          <h3 className="np-h3">Add customers</h3>
          <div className="rv-forms">
            <form action={addAction} className="rv-form">
              <fieldset>
                <legend>One at a time</legend>
                <label className="rv-field">
                  <span>Name</span>
                  <input type="text" name="name" required maxLength={REVIEW_CUSTOMER_NAME_MAX} autoComplete="off" />
                </label>
                <label className="rv-field">
                  <span>Email</span>
                  <input type="email" name="email" required maxLength={REVIEW_CUSTOMER_EMAIL_MAX} autoComplete="off" />
                </label>
                <Statement id="rv-statement-one" />
              </fieldset>
              <button type="submit" className="np-btn np-btn-primary">
                Add customer
              </button>
            </form>
            <form action={uploadAction} className="rv-form">
              <fieldset>
                <legend>Upload a CSV file</legend>
                <p className="np-small">
                  One customer per line: the name, a comma, then the email. Up to {REVIEW_CSV_MAX_ROWS} at a time. Anyone already on your list is skipped.
                </p>
                <label className="rv-field">
                  <span>CSV file</span>
                  <input type="file" name="file" accept=".csv,text/csv" required />
                </label>
                <Statement id="rv-statement-csv" />
              </fieldset>
              <button type="submit" className="np-btn np-btn-primary">
                Upload customers
              </button>
            </form>
          </div>
        </>
      ) : null}
    </section>
  );
}

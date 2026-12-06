import type { ReactElement } from "react";
import { offerDayLabel } from "@/app/_lib/site-offers/banner";
import { TAKEDOWN_REASON_OWNER_LINE, type OfferTakedownNotice } from "@/app/_lib/site-offers/takedown";
import { OfferForm, type OfferDraft, type OfferMessage } from "./offer-banner";

type Action = (formData: FormData) => Promise<void>;

/**
 * Issue #211 (Terms §5): on My site, the owner's note that we took their offer
 * down, when, and the plain line for the reason, with the form to post a
 * corrected one. Drawn only after an ops takedown (`offerTakedownNotice`):
 * the portal still draws no offer section of its own (#172). On screen only;
 * the operator's name and note never reach the owner. `day` is the takedown's
 * calendar day in the business's own zone, YYYY-MM-DD.
 */
export function OfferTakedownNote({
  notice,
  day,
  canPost,
  today,
  saveAction,
  message,
  draft,
}: {
  notice: OfferTakedownNotice | null;
  day: string;
  canPost: boolean;
  today: string;
  saveAction: Action;
  message?: OfferMessage;
  draft?: OfferDraft;
}): ReactElement | null {
  if (notice === null) return null;
  const messageBox = message ? (
    <div className={`offer-msg offer-msg-${message.tone}`} role={message.tone === "error" ? "alert" : "status"}>
      {message.lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </div>
  ) : null;

  if (notice.kind === "corrected") {
    return (
      <section className="offer np-card" id="offer" aria-labelledby="offer-h">
        <h2 className="np-h2" id="offer-h">
          Your offer
        </h2>
        {messageBox}
        <p className="np-body">We took down your earlier offer on {offerDayLabel(day)}. The corrected offer you posted since replaces it.</p>
      </section>
    );
  }

  return (
    <section className="offer np-card" id="offer" aria-labelledby="offer-h">
      <h2 className="np-h2" id="offer-h">
        We took down your offer
      </h2>
      {messageBox}
      <div className="offer-current" role="status">
        {notice.offerText ? <p className="offer-text">{notice.offerText}</p> : null}
        <p className="np-body">
          We took this offer down on {offerDayLabel(day)}. {TAKEDOWN_REASON_OWNER_LINE[notice.reason]} Your site no longer shows it.
        </p>
      </div>
      {canPost ? (
        <>
          <p className="np-body offer-intro">You can post a corrected offer here. We check it the same way before it shows on your site.</p>
          <OfferForm saveAction={saveAction} today={today} replacing={false} draft={draft} />
        </>
      ) : null}
    </section>
  );
}

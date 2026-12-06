import type { ReactElement } from "react";
import type { OwnerOfferView, OfferStatus } from "@/app/_lib/site-offers/store";
import {
  isOfferReason,
  OFFER_ATTEST_LABEL,
  OFFER_ATTEST_OFF_LABEL,
  OFFER_REASONS,
  offerTakesAmountOff,
  type OfferReason,
} from "@/lib/pipeline/offer-banner";
import { SITE_OFFER_MAX_DAYS, SITE_OFFER_PRICE_MAX, SITE_OFFER_TERMS_MAX, SITE_OFFER_TEXT_MAX } from "@/lib/providers/db/site-offers";
import { offerDayLabel } from "@/app/_lib/site-offers/banner";

type Action = (formData: FormData) => Promise<void>;

const STATUS_LABEL: Readonly<Record<OfferStatus, string>> = {
  showing: "Showing now",
  scheduled: "Scheduled",
  ended: "Ended",
};

export interface OfferMessage {
  readonly tone: "ok" | "error";
  readonly lines: readonly string[];
}

/** The line for `?offer=` and the reasons for `?offer_why=`, from fixed copy only. */
export function offerMessage(value: string | undefined, why: string | undefined): OfferMessage | undefined {
  if (value === "saved") return { tone: "ok", lines: ["Offer saved. It shows on your site on the dates you set."] };
  if (value === "removed") return { tone: "ok", lines: ["Offer taken down. Your site no longer shows it."] };
  if (value === "unavailable") return { tone: "error", lines: ["The offer banner comes with the Growth and Command plans."] };
  if (value === "length") {
    return { tone: "error", lines: [`Keep the offer to ${SITE_OFFER_TEXT_MAX} characters, the amount to ${SITE_OFFER_PRICE_MAX} and the terms to ${SITE_OFFER_TERMS_MAX}, each on one line.`] };
  }
  if (value === "dates") {
    return { tone: "error", lines: [`Pick an end date that is today or later, on or after the start date, and within ${SITE_OFFER_MAX_DAYS} days of it.`] };
  }
  if (value === "attest") return { tone: "error", lines: ["Tick the box that says the offer is yours and true, and that you will honor it through the last day."] };
  if (value === "attest_off") {
    return { tone: "error", lines: ["Your offer takes an amount off. Tick the box that says it is off the price you normally charge for this work."] };
  }
  if (value === "claims") {
    const codes = (why ?? "").split(",").filter(isOfferReason);
    const lines = [...new Set<OfferReason>(codes)].map((c) => OFFER_REASONS[c]);
    return { tone: "error", lines: ["We can't put that offer on your site yet.", ...lines] };
  }
  return undefined;
}

/** The query keys a refusal sends the owner's entries back in: key, form field, longest kept. */
export const OFFER_DRAFT_FIELDS = [
  ["o_text", "offerText", SITE_OFFER_TEXT_MAX],
  ["o_price", "price", SITE_OFFER_PRICE_MAX],
  ["o_terms", "terms", SITE_OFFER_TERMS_MAX],
  ["o_start", "startsOn", 10],
  ["o_end", "endsOn", 10],
] as const;

export interface OfferDraft {
  readonly offerText: string;
  readonly price: string;
  readonly terms: string;
  readonly startsOn: string;
  readonly endsOn: string;
}

/** The owner's entries from a refusal's query, or undefined. React escapes them as text and attribute values. */
export function offerDraft(q: Readonly<Record<string, string | undefined>>): OfferDraft | undefined {
  if (q.o_text === undefined) return undefined;
  const day = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "");
  return {
    offerText: (q.o_text ?? "").slice(0, SITE_OFFER_TEXT_MAX),
    price: (q.o_price ?? "").slice(0, SITE_OFFER_PRICE_MAX),
    terms: (q.o_terms ?? "").slice(0, SITE_OFFER_TERMS_MAX),
    startsOn: day(q.o_start),
    endsOn: day(q.o_end),
  };
}

export const OFFER_CSS = `
.offer{margin:24px 0}
.offer .np-eyebrow{margin:0 0 4px;color:var(--np-accent)}
.offer .np-h2{margin:0 0 8px}
.offer-intro{margin:0 0 14px}
.offer-current{border:1px solid var(--np-line);border-radius:var(--np-radius-s);padding:14px;margin:0 0 16px;display:grid;gap:6px}
.offer-current p{margin:0}
.offer-current .offer-text{font-weight:800;font-size:17px}
.offer-current form{margin-top:6px}
.offer-status{justify-self:start;border:1px solid var(--np-line);border-radius:999px;padding:4px 8px;font-size:12px;font-weight:800}
.offer-status-showing{border-color:var(--np-accent);color:var(--np-accent)}
.offer-status-ended{color:var(--np-ink-muted)}
.offer-form{display:grid;grid-template-columns:1fr 1fr;gap:12px;align-items:end}
.offer-form label{display:grid;gap:6px;font-weight:800;font-size:14px}
.offer-form input{width:100%;box-sizing:border-box;border:2px solid var(--np-line);border-radius:var(--np-radius-s);padding:10px 12px;font:inherit;background:var(--np-surface)}
.offer-form .offer-wide{grid-column:1 / -1}
.offer-form .np-small{grid-column:1 / -1;margin:0}
.offer-form button{justify-self:start}
.offer-form .offer-attest{grid-column:1 / -1;display:flex;gap:10px;align-items:flex-start;font-weight:600}
.offer-form .offer-attest input{width:20px;height:20px;flex:none;margin:2px 0 0}
.offer-msg{margin:0 0 14px;padding:10px 12px;border-radius:var(--np-radius-s);border:1px solid var(--np-line)}
.offer-msg p{margin:0}
.offer-msg p+p{margin-top:6px}
.offer-msg-ok{border-color:var(--np-accent)}
.offer-msg-error{border-color:var(--np-danger)}
@media (max-width:640px){.offer-form{grid-template-columns:1fr}}
`;

export function OfferBannerSection({
  view,
  saveAction,
  removeAction,
  message,
  draft,
}: {
  view: OwnerOfferView | null;
  saveAction: Action;
  removeAction: Action;
  message?: OfferMessage;
  draft?: OfferDraft;
}): ReactElement | null {
  if (view === null) return null;
  const offer = view.offer;
  return (
    <section className="offer np-card" id="offer" aria-labelledby="offer-h">
      <p className="np-eyebrow">Site offer</p>
      <h2 className="np-h2" id="offer-h">
        Offer banner
      </h2>
      <p className="np-body offer-intro">
        Type one short offer and pick the dates. It shows at the top of each page of your site from the start date through the end
        date, then comes down by itself. If your home page has an offer spot in its hero, the offer shows there as a coupon instead.
      </p>

      {message ? (
        <div className={`offer-msg offer-msg-${message.tone}`} role={message.tone === "error" ? "alert" : "status"}>
          {message.lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      ) : null}

      {offer && view.status ? (
        <div className="offer-current">
          <span className={`offer-status offer-status-${view.status}`}>{STATUS_LABEL[view.status]}</span>
          <p className="offer-text">{offer.offerText}</p>
          {offer.price ? <p className="np-small">Amount: {offer.price}</p> : null}
          {offer.terms ? <p className="np-small">{offer.terms}</p> : null}
          <p className="np-small">
            {offerDayLabel(offer.startsOn)} through {offerDayLabel(offer.endsOn)}
          </p>
          {view.status !== "ended" ? (
            <form action={removeAction}>
              <button type="submit" className="np-btn np-btn-ghost">
                Take it down now
              </button>
            </form>
          ) : null}
        </div>
      ) : null}

      <OfferForm saveAction={saveAction} today={view.today} replacing={offer !== null} draft={draft} />
    </section>
  );
}

/** The offer form, shared by the offer section and the takedown note (issue #211). Every rule is checked again on the server. */
export function OfferForm({
  saveAction,
  today,
  replacing,
  draft,
}: {
  saveAction: Action;
  today: string;
  replacing: boolean;
  draft?: OfferDraft;
}): ReactElement {
  return (
    <form action={saveAction} className="offer-form">
      <label className="offer-wide">
        <span>{replacing ? "New offer (replaces the one above)" : "Your offer"}</span>
        <input name="offerText" required maxLength={SITE_OFFER_TEXT_MAX} placeholder="Fall furnace tune-up" defaultValue={draft?.offerText} />
      </label>
      <label className="offer-wide">
        <span>Amount (optional)</span>
        <input name="price" maxLength={SITE_OFFER_PRICE_MAX} placeholder="from $189" defaultValue={draft?.price} />
      </label>
      <label className="offer-wide">
        <span>Terms (optional)</span>
        <input name="terms" maxLength={SITE_OFFER_TERMS_MAX} placeholder="One per household. Not with other discounts." defaultValue={draft?.terms} />
      </label>
      <label>
        <span>First day</span>
        <input name="startsOn" type="date" required defaultValue={draft?.startsOn || today} min={today} />
      </label>
      <label>
        <span>Last day</span>
        <input name="endsOn" type="date" required min={today} defaultValue={draft?.endsOn || undefined} />
      </label>
      <p className="np-small">
        State the amount. Leave out &quot;up to&quot;, &quot;was&quot; or &quot;regular&quot; prices, &quot;today only&quot;, asterisks and
        financing. Write any condition out in the terms line.
      </p>
      <label className="offer-attest">
        <input type="checkbox" name="attest" value="yes" required />
        <span>{OFFER_ATTEST_LABEL}</span>
      </label>
      <p className="np-small">Needed only when the amount or the offer takes an amount off, like &quot;$50 off&quot;:</p>
      <label className="offer-attest">
        <input type="checkbox" name="attestOff" value="yes" required={draft ? offerTakesAmountOff(draft) : false} />
        <span>{OFFER_ATTEST_OFF_LABEL}</span>
      </label>
      <button type="submit" className="np-btn np-btn-primary">
        Save offer
      </button>
    </form>
  );
}

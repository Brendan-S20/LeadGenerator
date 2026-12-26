import { DOMAIN_IF_WE_REGISTER } from "@/lib/render/html";
import { PRIVATE_LINK_ONLY } from "@/app/_lib/billing/copy";
import { magicLinkWorksOnceLine } from "./notices";

/**
 * Funnel copy for the accounts flow. Canonical source:
 * `docs/copy-funnel-spec.md` (growth, sprint 2026-09-21-e), wired verbatim
 * where a render surface exists for it. The three customer emails
 * (`magic_link`, `receipt`, `subscription_canceled`) are not here: their
 * approved, pinned wording lives in `./notices.ts` (INV-28 ruling
 * 2026-09-27); the two older email body functions that lived here are
 * retired, and `notices.test.ts` asserts their lines gone.
 */

/** Verbatim, docs/copy-funnel-spec.md section 2. */
export function claimHeadline(businessName: string): string {
  return `Make ${businessName} yours.`;
}

/**
 * Section 2's pitch, three paragraphs in wedge order: ownership, then
 * no-sales-call as integrity, then terms.
 *
 * The first paragraph is the compliance office's (INV-28 ruling 2026-09-27,
 * sprint gg, item 8): the claim page shows the tier ladder, whose ladder line
 * labels "your own domain" Coming, so the domain clause is the conditional
 * `DOMAIN_IF_WE_REGISTER` (imported, never typed), and the profile clause
 * says what is true today (INV-5: manager, never owner) without stating
 * profile work as present.
 *
 * Three strings, not one joined string, because the spec's shape is three
 * paragraphs and the claim page renders one `<p>` each. The export pair does
 * not live in here: it is single-sourced in `src/lib/render/html.ts` and
 * rendered after the pitch, profile sentence first, never merged (INV-26).
 */
export const CLAIM_PITCH: readonly string[] = [
  `${DOMAIN_IF_WE_REGISTER} The site and the writing are yours, and every photo you send us stays yours. Your Google Business Profile stays yours the whole time. Any work we do on it, we do as your manager and never as its owner, which is how Google requires anyone who works on your profile to do it.`,
  "There is no sales call. What this page says is the deal. There is no rep whose promises land somewhere different from the agreement, because there is no rep.",
  "No contract. No setup fee. Cancel from your account any time, no notice period.",
];

/**
 * The claim page's sent state, INV-28 ruling 2026-09-27 (sprint gg) item 4,
 * under the heading "Check your email". Its middle sentence is the wired
 * `magic_link` version 2's "It works once and expires in {ttl_minutes}
 * minutes.", with the minutes from `MAGIC_LINK_TTL_SECONDS` through the
 * composer's own helper, so the page and the email never disagree.
 */
export function claimSentLine(ttlSeconds?: number): string {
  return `We sent you a link to sign in. ${magicLinkWorksOnceLine(ttlSeconds)} No link yet? Check spam, or ask again below.`;
}

/**
 * The signed-out `/account` page (issue #85): one email field and one button
 * that mails a sign-in link to an address that already owns a site.
 * `docs/copy-funnel-spec.md` section 6.3.
 */
export const ACCOUNT_SIGNED_OUT_LINE = "Enter the email for your CustomerReady site. We'll send you a link to sign in.";
/** Issue #476: the signed-out /account's way out, while /start is live. The second string is the link. */
export const ACCOUNT_NO_SITE_LEAD = "No site yet?";
export const ACCOUNT_NO_SITE_LINK = "Get your site started";
export const ACCOUNT_LINK_EMAIL_LABEL = "Your email";
export const ACCOUNT_LINK_BUTTON = "Send me a sign-in link";

/**
 * Shown after every request, whatever the address: it never says whether the
 * address owns a site. The second sentence is the wired `magic_link` version
 * 2's works-once sentence, as on the claim page, so the page and the email agree.
 */
/**
 * Issue #103: a throttled sign-in link request says when to try again,
 * never a silent success and never "something went wrong". Minutes, rounded
 * up, never below one.
 */
export function retryMinutesOf(retryAfterSeconds: number | undefined): number | null {
  if (retryAfterSeconds === undefined || !Number.isFinite(retryAfterSeconds)) return null;
  return Math.max(1, Math.ceil(retryAfterSeconds / 60));
}

/** A `retry` query value as whole minutes, or null when it is not one (1 to 1440). */
export function parseRetryMinutes(value: unknown): number | null {
  if (typeof value !== "string" || !/^\d{1,4}$/.test(value)) return null;
  const n = Number(value);
  return n >= 1 && n <= 1440 ? n : null;
}

export function aboutMinutes(n: number): string {
  return `about ${n} ${n === 1 ? "minute" : "minutes"}`;
}

/** The throttled line on `/account` and the claim form. Null minutes: no number to give. */
export function tooManyRequestsLine(minutes: number | null): string {
  return minutes === null ? "Too many requests. Try again in a few minutes." : `Too many requests. Try again in ${aboutMinutes(minutes)}.`;
}

export function accountLinkSentLine(ttlSeconds?: number): string {
  return `If that email owns a CustomerReady site, a sign-in link is on its way. ${magicLinkWorksOnceLine(ttlSeconds)}`;
}

/**
 * The account page's published panel, INV-28 ruling 2026-09-27 (sprint gg)
 * item 3. Renders only when the preview link is non-null: without it, "the
 * private link below" points at nothing. Its second sentence is the ladder
 * line's, shared, so the two surfaces agree.
 */
export const ACCOUNT_PRIVATE_LINK_LINE = `For now your site is at the private link below. ${PRIVATE_LINK_ONLY}`;

/** Verbatim, section 2. */
export const LADDER_FOOTER = "$0 setup, month to month, cancel anytime, all three tiers.";

/** Verbatim, section 2. */
export const EMAIL_ASK_LABEL = "Where should we send it?";
/** Verbatim, section 2. */
export const EMAIL_ASK_HELP = "We send one link. No password to make up or remember.";
/** Verbatim, section 2. */
export const SEND_LINK_BUTTON = "Send My Link";

/**
 * Section 6, the account page's state line. `claimed` is compliance
 * condition GG-P1's approved line (docs/03, INV-28, "Status 2026-09-27, the
 * sprint gg copy and wave A reviewed before push"). The retired line asked
 * the owner to pick a plan so his site would publish, over a ladder whose line
 * says every plan stays at a private link (PS6).
 *
 * `canceled` and `paused` are the compliance office's (INV-28 ruling
 * 2026-09-27, "The account page lines"; canceled reworded 2026-12-26). A line
 * naming stopped work returns only when that work exists, reviewed first.
 * `paused` is not a subscription state: it is an active plan whose collection
 * is paused (behavior void, ADR-0025), shown in place of the active line.
 * Issue #251: a paused plan's site leaves its public address (ADR-0034
 * decision 9, both pause paths), so the line no longer says the site stays
 * up. Proposed on the #251 draft PR, pending legal.
 *
 * The canceled state's old second line (the "you keep" sweep) is withdrawn
 * with no replacement (INV-26 ruling 2026-09-27). The canceled page renders
 * this line, the site line, then the export sentences chosen per tenant in
 * `./notices.ts`.
 */
export const ACCOUNT_STATE_COPY: Record<"claimed" | "active" | "paused" | "past_due" | "canceled", string> = {
  claimed: "Pick a plan below when you're ready.",
  active: "Billed in test mode. Your site is built and paid for.",
  paused:
    "Your plan is paused. You won't be charged for the time it's paused. Your public site is offline until your plan turns back on. If your site changed while it was paused, it can go back up after you review it. Your private link still works.",
  past_due:
    "Your last payment didn't go through. Update your card and we'll try again. Nothing on your site changes while we retry.",
  canceled: "Your plan is canceled and will not renew. If you have an unpaid bill, we still charge your card for it.",
};

/** The canceled line when every card retry failed and that ended the plan: the last bill is let go (Brendan, 2026-12-26). */
export const CANCELED_BILL_LET_GO_LINE = "Your plan is canceled and will not renew.";

/**
 * KK6-F2, approved verbatim (docs/03, "Ruling 2026-09-30 (sprint kk22)", "The
 * three F2 claimed-state lines"): the claimed state line while the confirm
 * step (L10-kk2) is on and the facts are not confirmed. `claimed` above
 * renders only when the facts are confirmed, or when the step is off
 * (`FACT_CONFIRM_STEP_ENABLED` false), where the plan buttons render as they
 * always did. Chosen by `stateLine` in `src/app/control/account/status.tsx`.
 */
export const CLAIMED_FACTS_LINES: Readonly<Record<"needs_confirmation" | "held" | "unavailable", string>> = Object.freeze({
  needs_confirmation: "Check the facts on My site. Plans open when you confirm them.",
  held: "Plans are on hold while your report is open.",
  unavailable: "Plans are not open yet. We can't show you your business facts right now.",
});

/** Issue #896: the claimed line for a tenant with no phone, for whom confirming the facts does not open plans. */
export const CLAIMED_FACTS_NO_PHONE_LINE = "Check the facts on My site. Plans need your business phone number first.";

/**
 * Issue #898: the lines for the signed-out /account, where the email box is
 * right below. The signed-in page keeps `ERROR_LINES` (view.tsx), as does a
 * link whose address the box cannot mail (`_unclaimed` codes), except where
 * that line would be untrue.
 */
export const SIGNED_OUT_ERROR_LINES: Readonly<Record<string, string>> = Object.freeze({
  expired: "That link expired. Enter your email for a new one.",
  used: "That link was already used. Enter your email for a new one.",
  sign_in_failed: "Sign-in didn't finish. Try your link again, or enter your email for a new one.",
  // The link's use was recorded before the failure, so trying it again cannot work.
  sign_in_failed_used: "Sign-in didn't finish. Enter your email for a new one.",
  // Used up, and the box would mail this address nothing: neither "try your link again" nor the box works.
  sign_in_failed_used_unclaimed: "Sign-in didn't finish. Ask for a new one from your claim page.",
  signed_out: "Sign in again with your email.",
});

/** Issue #898: the same link failures for someone already signed in, whose page has no email box. */
export const SIGNED_IN_ERROR_LINES: Readonly<Record<string, string>> = Object.freeze({
  expired_signed_in: "That link expired. You're already signed in.",
  used_signed_in: "That link was already used. You're already signed in.",
  sign_in_failed_signed_in: "That sign-in didn't finish. You're still signed in.",
});

/**
 * PB1a, approved verbatim (docs/03, "Ruling 2026-09-30 (sprint kk23b): PB1a
 * held line"), for a sale hold with `why: "pack_held"` only: on /account in
 * the claimed status line's place and the plans' place, once; on
 * /claim/<slug>, under `PACK_HELD_TITLE`, only after the share token
 * verifies. The other hold reasons are not about the kind of business, so
 * they never show it: /account shows `CLAIMED_FACTS_LINES.unavailable`, the
 * claim page its 404 or its generic line.
 */
export const PACK_HELD_LINE = "Plans are not open yet for businesses like yours.";
export const PACK_HELD_TITLE = "Not open yet";

/**
 * Issue #52: under the cancel button. The cancel runs to the end of the paid
 * period (Brendan, 2026-10-18), so the old "Immediate ... Billing stops the
 * moment you confirm" is retired. Says what Terms section 8 says.
 */
/**
 * Issue #251: under the cancel button while the plan is paused. The general
 * line says the site stays up until the period ends, which is false of a
 * paused plan: its public site is already offline and stays offline. The
 * cancel still runs to the end of the period, and nothing more is charged
 * (the pause voids what it would bill). Proposed on the #251 draft PR,
 * pending legal.
 */
export const CANCEL_BUTTON_FINE_PRINT_PAUSED =
  "Month to month, no retention offer, no fee for canceling. You are not charged again. Your plan ends at the end of the current billing period, and your public site stays offline.";

export const CANCEL_BUTTON_FINE_PRINT =
  "Month to month, no retention offer, no fee for canceling. You are not charged again. Your plan and your site stay up until the end of the period you already paid for.";

/*
 * Under the cancel button when a bill is unpaid, and the line added after a
 * cancel (Brendan, 2026-12-26). `./billing-lines.ts` picks one; amounts and
 * dates come from the billing provider, never computed here.
 */
export function cancelFinePrintPlanBill(amount: string, startDate: string, endDate: string): string {
  return `Month to month, no retention offer, no fee for canceling. Your ${amount} bill for ${startDate} to ${endDate} is not paid yet. If you cancel, we will still charge your card for it. After that, you are not charged again. If it is paid, your plan and your site stay up until ${endDate}.`;
}

export function cancelFinePrintSeparateBill(amount: string, endDate: string): string {
  return `Month to month, no retention offer, no fee for canceling. You have a separate unpaid bill of ${amount}. If you cancel, we will still charge your card for it. After that, you are not charged again. Your plan and your site stay up until ${endDate}.`;
}

export const CANCEL_FINE_PRINT_BILL_UNKNOWN =
  "Month to month, no retention offer, no fee for canceling. If you have an unpaid bill, we will still charge your card for it. Your plan will not renew.";

export function canceledBillLine(amount: string): string {
  return `Your ${amount} bill is still due. We will charge your card for it. After that, you are not charged again.`;
}

/** Issue #52: the cancel was refused because invoice items are waiting to be billed (Stripe's L6 refusal). Nothing changed. */
export const CANCEL_PENDING_CHARGES_LINE =
  "We couldn't schedule your cancel because a charge is still waiting to be billed. Nothing was changed. Contact us and we will sort it out.";

/** Verbatim, section 7, `{date}` filled from the subscription's `canceledAt`. */
export function cancelConfirmation(date: string): string {
  return `Canceled, effective ${date}. No fee, no notice period. You're welcome to come back any time.`;
}

// ------------------------------------------------ live lines, L10-gg4 and gg5

/*
 * docs/copy-funnel-spec.md 6.1 and 6.2, approved verbatim by the compliance
 * office (docs/03 INV-28, "Ruling 2026-09-27 (sprint hh), the live billing
 * lines and the past-due control"). Each mode-worded line is chosen by its
 * own object's live flag (the subscription record's for the state and
 * renewal lines, each receipt's for its own row); a missing flag renders
 * neither version. The past-due lines, the update-card button and its line,
 * the cancel control, DISCLOSURE_FEE and DISCLOSURE_GBP do not vary by mode
 * and never wait on the flag (condition (b)). The logic lives in
 * `./billing-lines.ts`.
 */

/** 6.1, the active state line for a live record (live A). The test line stays `ACCOUNT_STATE_COPY.active`. */
export const ACCOUNT_ACTIVE_LIVE = "Your plan is active. Your site is built and paid for.";

/** 6.2, past due, a retry date scheduled. `{next_try_on}` is the open invoice's `next_payment_attempt` through `noticeDate`. */
export function pastDueRetryLine(nextTryOn: string, preposition: "on" | "by" = "on"): string {
  return `Your last payment didn't go through. Update your card and we'll try again ${preposition} ${nextTryOn}. Nothing on your site changes while we retry.`;
}

/** 6.2, past due, the provider says no retry is scheduled. */
export const PAST_DUE_NO_RETRY = "Your last payment didn't go through.";

/** 6.2, the button under the past-due state line. Sentence case, like Cancel subscription. */
export const UPDATE_CARD_BUTTON = "Update your card";

/** 6.2, the line under the button. */
export const UPDATE_CARD_LINE = "This opens a page run by the company that takes card payments.";

/** 6.2, portal failure A: any refusal or error from the portal session call, the live gate included. */
export const PORTAL_FAILED_LINE = "We couldn't open the card update page. Nothing was changed. Try again later.";

/** 6.1, a live receipt row whose invoice price maps to a tier (live A). */
export function receiptRowLive(amountPaid: string, paidOn: string, tierName: string): string {
  return `Paid ${amountPaid} on ${paidOn}, ${tierName} plan.`;
}

/** 6.1's fallback for a price that maps to no tier: the receipt's `paid_line.live` alone. */
export function receiptRowLiveNoTier(amountPaid: string, paidOn: string): string {
  return `Paid ${amountPaid} on ${paidOn}.`;
}

/**
 * Brendan's Stripe setting for a subscription after its last failed retry
 * (docs/03 INV-28, sprint hh ruling, "Brendan's decision, after the last
 * retry"): cancel, unpaid, or left past due. NOT DECIDED: null until he sets
 * it in the Stripe Dashboard, when this records his choice and the date he set
 * it. The past-due read-failed line and the no-retry line render only while
 * it is `cancel` or `unpaid`; otherwise both drop (the button stays).
 */
export const AFTER_LAST_RETRY: { readonly setting: "cancel" | "unpaid" | "left_past_due" | null; readonly setInStripeOn: string | null } = {
  setting: null,
  setInStripeOn: null,
};

/**
 * The ruling's pre-approved amendment: if the gg5 test-clock proof shows a
 * portal card update itself charges the open invoice, "on {next_try_on}"
 * becomes "by {next_try_on}". False until that proof says so.
 */
export const PORTAL_UPDATE_CHARGES_OPEN_INVOICE = false;

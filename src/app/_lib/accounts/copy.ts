/**
 * Funnel copy for the accounts flow. Canonical source:
 * `docs/copy-funnel-spec.md` (growth, sprint 2026-09-21-e). Every string
 * below is wired verbatim against that spec where a real render surface
 * exists for it; two blocks (the magic-link and receipt email bodies) have
 * no free-text field on `providers().email`'s closed template union today
 * (`MagicLinkData`/`ReceiptData` carry structured fields only, no prose), so
 * they are kept here as the canonical text for whenever a real email
 * renderer composes one, not sent anywhere yet. Marked accordingly below.
 */

/** Verbatim, docs/copy-funnel-spec.md section 2. */
export function claimHeadline(businessName: string): string {
  return `Make ${businessName} yours.`;
}

/**
 * Section 2's pitch, re-cut 2026-09-22 to three paragraphs in wedge order:
 * ownership, then no-sales-call as integrity, then terms. The domain word is
 * the primary gated line, unlocked 2026-09-23 by ADR-0013 (the customer is
 * the registrant); the retired safe-now fallback must not come back.
 *
 * Three strings, not one joined string, because the spec's shape is three
 * paragraphs and the claim page renders one `<p>` each. The export pair does
 * not live in here: it is single-sourced in `src/lib/render/html.ts` and
 * rendered after the pitch, profile sentence first, never merged (INV-26).
 */
export const CLAIM_PITCH: readonly string[] = [
  "The domain goes in your name. The site and the writing are yours, and every photo you send us stays yours. Your Google Business Profile stays yours the whole time, and we work on it as your manager, which is how Google requires anyone who works on your profile to do it.",
  "There is no sales call. What this page says is the deal. There is no rep whose promises land somewhere different from the agreement, because there is no rep.",
  "No contract. No setup fee. Cancel from your account any time, no notice period.",
];

/** Verbatim, section 2. */
export const LADDER_FOOTER = "$0 setup, month to month, cancel anytime, all three tiers.";

/** Verbatim, section 2. */
export const EMAIL_ASK_LABEL = "Where should we send it?";
/** Verbatim, section 2. */
export const EMAIL_ASK_HELP = "We send one link. No password to make up or remember.";
/** Verbatim, section 2. */
export const SEND_LINK_BUTTON = "Send My Link";

/** Verbatim, section 3. */
export const MAGIC_LINK_SUBJECT = "Here's your link";

/**
 * Verbatim, section 3, canonical for the day a real email renderer exists.
 * `providers().email!`'s `magic_link` template (`MagicLinkData`) carries only
 * `linkUrl` and `expiresAt`, no prose field, so this is not sent anywhere
 * today; `claim.ts` passes the structured data and the real transactional
 * provider (Resend, unwired this sprint) would be what composes this text
 * around it.
 */
export function magicLinkBody(businessName: string): string {
  return [
    "Hi,",
    "",
    `Tap this to sign in to ${businessName}'s CustomerReady account.`,
    "",
    "[ Sign In ]",
    "",
    "This link works once and expires in 15 minutes. Didn't ask for this? Ignore it, nothing happens.",
    "",
    "CustomerReady, a product of The North.",
  ].join("\n");
}

/** Verbatim, section 5. */
export const RECEIPT_SUBJECT = "Your CustomerReady receipt";

/**
 * Verbatim, section 5, same "no prose field yet" note as `magicLinkBody`.
 * `{day}` is the subscription's own `billingAnchorDay`.
 */
export function receiptBody(disclosureFeeLine: string, disclosureGbpLine: string, day: number): string {
  return [
    "Hi,",
    "",
    "Thanks. Here's your receipt.",
    "",
    `${disclosureFeeLine} Billed today in test mode, no real card was charged. Renews on the ${day} of each month.`,
    "",
    disclosureGbpLine,
    "",
    "Cancel any time from your account page. No fee, no notice period.",
    "",
    // Section 5's ownership sentence, added in the 2026-09-22 re-cut and
    // unlocked by ADR-0013. It sits after the cancel line on purpose: the
    // receipt is the first thing a burned owner re-reads.
    "The domain is in your name. It stays that way whether you stay or not.",
    "",
    "[ View Your Site ]   [ Manage Account ]",
    "",
    "CustomerReady, a product of The North.",
  ].join("\n");
}

/**
 * Verbatim, section 6. Only "claimed" has no direct row in the spec (the
 * spec's four states are active, past due, canceled, published-but-not-live);
 * "claimed" is the fifth, pre-subscription state this app's machine also
 * has, so its line is the one addition, written to the same register.
 */
export const ACCOUNT_STATE_COPY: Record<"claimed" | "active" | "past_due" | "canceled", string> = {
  claimed: "Pick a plan to publish your site.",
  active: "Billed in test mode. Your site is built and paid for.",
  past_due:
    "Your last payment didn't go through. Update your card and we'll try again. Nothing on your site changes while we retry.",
  canceled: "We've stopped writing, posting, and watching your profile.",
};

/**
 * Section 6, "Canceled" state, second line. The domain word was restored
 * 2026-09-23 on ADR-0013's decision.
 *
 * The export pair is deliberately not concatenated onto the end of this
 * string any more. It used to be, and the account page then drew all three
 * sentences as one paragraph, which is the merged reading INV-26 exists to
 * prevent: the seven-day number appeared to govern the site export too. The
 * page now renders EXPORT_PROFILE and EXPORT_SITE as their own paragraphs,
 * profile first, imported from the renderer where they are single-sourced.
 */
export const CANCELED_KEEPS =
  "You keep the domain, the Google Business Profile, and everything on the site as it stands today.";

/** Verbatim, section 7, `{date}` filled from the subscription's `canceledAt`. */
export function cancelConfirmation(date: string): string {
  return `Canceled, effective ${date}. No fee, no notice period. You're welcome to come back any time.`;
}

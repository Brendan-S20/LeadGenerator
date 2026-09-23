import { EXPORT_PROFILE, EXPORT_SITE } from "@/lib/render/html";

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
 * Section 2's pitch. The merged seven-day export sentence was removed
 * 2026-09-22 (INV-26, compliance F1); the export pair from
 * src/lib/render/html.ts closes it, profile sentence first.
 */
export const CLAIM_PITCH =
  "Northlight runs your website, your Google Business Profile, and your reviews, all under one roof, month to month. No contract, no setup fee. Cancel any time from your account. " +
  EXPORT_PROFILE +
  " " +
  EXPORT_SITE;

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
    `Tap this to sign in to ${businessName}'s Northlight account.`,
    "",
    "[ Sign In ]",
    "",
    "This link works once and expires in 15 minutes. Didn't ask for this? Ignore it, nothing happens.",
    "",
    "Northlight, a product of The North.",
  ].join("\n");
}

/** Verbatim, section 5. */
export const RECEIPT_SUBJECT = "Your Northlight receipt";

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
    "[ View Your Site ]   [ Manage Account ]",
    "",
    "Northlight, a product of The North.",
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
 * Section 6, "Canceled" state, second line. The seven-day number lives on
 * the profile sentence alone (INV-26); the domain word restored 2026-09-23
 * on ADR-0013's decision.
 */
export const CANCELED_KEEPS =
  "You keep the domain, the Google Business Profile, and everything on the site as it stands today. " +
  EXPORT_PROFILE +
  " " +
  EXPORT_SITE;

/** Verbatim, section 7, `{date}` filled from the subscription's `canceledAt`. */
export function cancelConfirmation(date: string): string {
  return `Canceled, effective ${date}. No fee, no notice period. You're welcome to come back any time.`;
}

import type { RebuiltResendRefusal } from "@/app/_lib/ops/rebuilt-notice-resend";

/**
 * The confirm page's words for the two generation writes. Operator-facing
 * only. A `.ts` module so the screenshot script renders the same strings the
 * page does.
 *
 * ADR-0023, consequences: "The confirm page says the attempt costs a model
 * call whether or not it passes and that the live site stays up." The cost is
 * ADR-0002's estimate, still unmeasured (no live model call has run), and the
 * page says so.
 */

export const REGENERATE_WHAT =
  "Regenerate builds a new version of this tenant's site from its confirmed facts, beside the live one. The new version replaces the live site only if it passes the full QA gate. If it fails, goes stale, or comes out identical, it is discarded and recorded. On the fixture replay channel, with no live model configured, an identical result is refused, because replay cannot change copy or brand.";

export const REGENERATE_COST_AND_UPTIME =
  "This costs a model call whether or not the new version passes: an estimated $0.45 on the API channel, not yet measured. The live site stays up the whole time.";

export const REGENERATE_CASES: readonly string[] = [
  "Claimed tenant: the colors and fonts are kept, and the customer is emailed only if the new version replaces the old one. If that email cannot be sent, the regenerate is refused before any spend.",
  "Nothing served yet: this runs a first generation instead, and clears any recorded failure first.",
  "Paying customer whose facts were edited and not yet confirmed: this builds an unpublished draft instead (INV-9, ruled 2026-10-29). Nothing live changes and no email is sent. The owner confirms the new facts on their account page, and only then does the draft replace the live site.",
  "The live site shows the owner's own photos: the new version carries every one still approved. One the owner asked to take down (withdrawn) comes off, is logged on its grant, and he is emailed. If the new version has no place for a photo he did not ask to take down, it is discarded and the live site keeps the photo.",
];

export const CLEAR_FAILED_WHAT =
  "Clear the failed generation so the tenant is eligible to generate again. A failed generation never replaced the served version, so this touches no live site: it only removes the recorded failure. Fix the cause first, or the next generation fails the same way.";

export const RESEND_NOTICE_WHAT =
  "Send again the rebuild notice that failed after the last regenerate: the approved site_rebuilt email, dated from when that version went live. Nothing is regenerated, no model call is made, and nothing is spent. It sends only while that version is still the live one.";

/** Why a re-send would be refused right now, by code (G2). Every one sends nothing and writes nothing. */
export const RESEND_REFUSAL_TEXT: Readonly<Record<RebuiltResendRefusal, string>> = {
  ledger_unavailable: "The operator audit ledger cannot be read on this deployment, so the owed notice cannot be found.",
  read_failed: "A read failed (the ledger, the live version or the account). Try again.",
  nothing_owed: "No rebuild notice is owed for this tenant: the last one sent, or there was no customer to tell.",
  no_record:
    "The failed notice was recorded before the live version's reference was kept, so which version it described cannot be proven. Tell the customer by hand.",
  not_served:
    "The version the notice describes is no longer live (another change replaced it), so the notice would describe a site that is not there. Tell the customer by hand.",
  not_found: "There is no prospect record for this slug.",
  no_email_sender: "No transactional email sender is configured, so the notice cannot be sent.",
  no_reply_to: "NORTHLIGHT_REPLY_TO is not set to a watched inbox, so the customer would have nowhere to answer.",
  no_recipient: "The account has no email address to send the notice to.",
  no_site_link: "No site link can be made for the notice (the preview secret is not set).",
  notice_unapproved: "The rebuild notice wording is not approved by compliance.",
  notice_facts_missing: "A fact the notice needs is missing, so it was not composed.",
  in_progress: "A re-send of this notice is already running in this process.",
};

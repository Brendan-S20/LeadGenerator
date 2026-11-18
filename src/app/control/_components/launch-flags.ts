import { PURCHASE_INCLUDES_DOMAIN_FLOW } from "@/lib/render/html";

/**
 * Control-host surfaces that are built but may not serve yet. Each flag is a
 * code constant, not an env var, so turning one on is a reviewed commit with
 * its conditions in the diff, the way `PURCHASE_INCLUDES_DOMAIN_FLOW` and the
 * notice approvals work. `as boolean` keeps both branches type-checked while
 * the value is false.
 *
 * While a flag is false its route answers 404 and nothing on the control host
 * links to it: the header's Samples item, the footer's Sample sites, Terms and
 * Privacy links and the form's privacy link all read these.
 */

/**
 * `/samples` and `/samples/<slug>`. docs/03, INV-10, ruling 2026-09-29 (sprint
 * kk), SG9: "The route is reviewed here under rule 6 with screenshots at 390
 * and 1280 before it serves." Turned on only in the commit that records that
 * review in the journal, with at least one sample recorded, registered and
 * passing its gate. Approved on PR #50, comment 6256409578 (2026-10-18);
 * G1 web name and absent-license checks recorded 2026-10-24 in the three
 * fixture READMEs and docs/03-compliance.md.
 */
export const SAMPLES_GALLERY_APPROVED = true as boolean;

/**
 * `/privacy`. docs/03, ruling 2026-09-29 (sprint kk), "what the privacy and
 * terms pages must contain", PV1 to PV10. Turned on once Brendan supplied the
 * operator facts in `docs/legal/privacy.md`, every bracket was removed and the
 * draft markers and notes were gone from the file. Even then the page refuses
 * to render while the file still carries a bracket or a draft marker
 * (`legalProblems`), so a flag flipped early still serves 404.
 *
 * When it turns on, the same ruling puts the link "beside the form's submit
 * button and in the footer of every control-host page": the landing's form
 * and the shared footer read this flag; the claim, account and checkout pages
 * have no footer yet and need one in that commit.
 */
export const PRIVACY_PAGE_APPROVED = true as boolean;

/**
 * `/terms`. Same ruling, TM1 to TM11 and X1 to X3. Turned on once Brendan's
 * brackets were filled and the draft markers were removed; it must pass before
 * `BILLING_LIVE_ENABLED` (L10-kk1). The same bracket and draft-marker refusal
 * applies.
 */
export const TERMS_PAGE_APPROVED = true as boolean;

/**
 * KK10-E2, the d/b/a line. docs/03, "Ruling 2026-09-30 (sprint kk10)", 12.12:
 * "It renders only after Brendan records in the journal the assumed-name
 * certificate for "CustomerReady": the state, the filing date and the
 * document number, or a copy under `docs/legal/`." Brendan's "it's a DBA" is a
 * decision, not a filing. Turned on only in a commit that cites that journal
 * line. When on, the footer's first line becomes growth's
 * `FOOTER_SERVICE_LINE` with E2 beside it, in place of E1. If the filed name
 * differs from "The North Consulting LLC" in anything but punctuation, the
 * filing governs and E1 and E2 go back to the office first.
 */
export const ASSUMED_NAME_FILING_RECORDED = false as boolean;

/**
 * KK10-C1, the contact inbox. One constant, rendered only behind
 * `CONTACT_INBOX_LIVE`, on every surface that could show it: the landing
 * footer (and so the shared footer), K3-Q8's long answer, and the legal
 * pages' `{{CONTACT_INBOX}}` token (PV1, PV8, TM1). There is no fallback
 * address: while the flag is off, `contactInbox()` is null. Issue #26 made the
 * same address the published operator contact (`OPERATOR_EMAIL` in
 * ./landing-copy and docs/legal/), so it now serves on the footer and the
 * legal pages whatever this flag says.
 *
 * INV-8: a receiving mailbox on the transactional domain. Never a from or
 * reply-to address on cold outbound.
 */
export const CONTACT_INBOX = "support@customerready.app";

/**
 * Flips in a commit that cites a journal line recording all three of (a) the
 * Workspace mailbox exists as a user mailbox, not an alias or an empty group;
 * (b) customerready.app MX resolves to Google, read live that day; (c) a
 * message sent from an outside account reached the inbox and Brendan read it,
 * with the date. docs/03 kk10, KK10-C1.
 */
export const CONTACT_INBOX_LIVE = true as boolean;

/** The address to render, or null while the inbox is not proven live. No fallback. */
export function contactInbox(live: boolean = CONTACT_INBOX_LIVE): string | null {
  return live ? CONTACT_INBOX : null;
}

/**
 * K3-D3's full line needs both the designer's journal line (the phone in the
 * header of every page, all five themes) and a test that claim or checkout
 * refuses a tenant with no phone. Neither exists as of 2026-09-29, so the
 * pinned fallback ships. `page.test.ts` fails if this turns on while
 * `NO_PHONE_REFUSAL_TEST` (in `./landing-conditions`) does not exist. The
 * Foundation lineup's tap-to-call line waits on it too: a tenant with no phone
 * gets no call bar.
 */
export const PHONE_EVERY_PAGE_CONFIRMED = true as boolean;

/**
 * docs/copy-funnel-spec.md 14.0 and docs/03 "Ruling 2026-10-01 (sprint ll1)",
 * Part 2. `LEAD_CAPTURE_LIVE` is true only when ADR-0028's LF1 to LF10 are all
 * met on a deployment that can serve a real tenant; `LEAD_COUNT_LIVE` when the
 * owner's weekly count is built as Part 1 defines it (stored requests minus
 * those marked not a request, weeks with zero shown). Both false: the form is
 * built (ADR-0028, `src/app/_lib/leads`) and inert everywhere, published
 * sites included; issue #259 lists what is still open. Turning either on is a
 * reviewed commit that cites the ruling.
 */
export const LEAD_CAPTURE_LIVE = false as boolean;
export const LEAD_COUNT_LIVE = false as boolean;

/**
 * Issue #41, ADR-0034. The launch hold from issue #1: nothing goes public
 * for a real business until Brendan turns this on. While false, the publish
 * step refuses every tenant before any read or write and the owner sees
 * `PUBLISH_HOLD_LINE`. The owner can still review the pages and confirm
 * them; the confirmation is recorded and counts once this turns on.
 * Turning it on is a reviewed commit that cites Brendan's go in the journal.
 *
 * On: Brendan's go in Leadership, 2026-10-28: "If it's safe and makes sense,
 * let's do the PUBLISH_LIVE." At the flip, no tenant was published (three
 * tenants, all `preview`, `published_at` null). Turning this on publishes
 * nothing by itself: each site still goes public only through the ops
 * Publish, one tenant at a time.
 */
export const PUBLISH_LIVE = true as boolean;

/**
 * ADR-0034. While false, a published site (on its customerready.app address
 * or a custom domain) serves `noindex, nofollow` in its header and its
 * `<meta name="robots">`. True sends `index, follow`. Brendan approves
 * indexing separately from publishing, in its own commit.
 */
export const PUBLIC_SITES_INDEXABLE = false as boolean;

/**
 * Whether a test-mode plan may publish. Lives in `@/lib/domains/published`
 * so the Edge middleware can read it without this module's imports; listed
 * here with the other launch constants. False.
 */
export { PUBLISH_TEST_MODE_ALLOWED } from "@/lib/domains/published";

/**
 * 14.0: lead capture is live and a paid site is public at purchase. Derived,
 * never set by hand (the ruling's words). Every line that tells a buyer
 * requests reach him renders only under this.
 */
export const LEADS_REACH_OWNER: boolean = LEAD_CAPTURE_LIVE && PURCHASE_INCLUDES_DOMAIN_FLOW;

/**
 * Issue #125, ADR-0048: the pro directory at `/pros`, `/pros/<trade>`,
 * `/pros/<trade>/<city>`, `/pros/b/<slug>` and the consumer pages under
 * `/pros/me`. While false every directory route answers 404, nothing on the
 * control host links to it, and the owner's opt-in section in /account does
 * not render. Turning it on is a reviewed commit that cites Brendan's visual
 * Ready and the legal review of the directory terms and review policy
 * (`docs/legal/directory-terms.md` still carries placeholders).
 */
export const DIRECTORY_LIVE = false as boolean;

/**
 * Issue #11, ADR-0049: Command call tracking. Lives in
 * `@/app/_lib/call-tracking/flag` beside the conditions for turning it on;
 * listed here with the other launch constants. False.
 */
export { CALL_TRACKING_LIVE } from "@/app/_lib/call-tracking/flag";

/**
 * Issue #68, ADR-0052: Growth owner text alerts. Lives in `@/app/_lib/growth-sms/flag` beside the conditions for
 * turning it on; listed here with the other launch constants. False.
 */
export { GROWTH_SMS_ALERTS_LIVE } from "@/app/_lib/growth-sms/flag";

/**
 * Issue #12, ADR-0050: missed-call text-back and two-way texting. Lives in
 * `@/app/_lib/sms/flag` beside the conditions for turning it on. False, and
 * texting also needs CALL_TRACKING_LIVE.
 */
export { SMS_TEXT_BACK_LIVE } from "@/app/_lib/sms/flag";

/**
 * Issue #125, ADR-0048. While false, every directory page serves
 * `noindex, nofollow` and `/pros` stays out of the sitemap. Brendan approves
 * indexing separately from going live, in its own commit, the way
 * `PUBLIC_SITES_INDEXABLE` works. Indexing needs both flags.
 */
export const DIRECTORY_INDEXABLE = false as boolean;

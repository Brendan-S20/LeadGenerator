import type { IndexApproveRefusal } from "@/app/_lib/indexing/approve";

/**
 * The words on /ops/indexing (issue #41): the result line each approve or
 * revoke lands on (`?idx=`) and one line per refusal code. Operator-facing
 * only. A `.ts` module so the screenshot script and the tests read the same
 * strings the page does.
 */

export const INDEX_REFUSAL_TEXT: Readonly<Record<IndexApproveRefusal, string>> = {
  sample: "This is a sample site. Samples are never indexed.",
  not_live: "The site is not live. Publish it first; only a published site can be approved.",
  no_site: "No stored site to approve.",
  facts_changed: "The facts changed after the site was built. Regenerate and publish first.",
  not_paying: "No active, paid live-mode plan. Only a paying customer's site can be listed.",
  not_reviewed: "The owner has not approved the version that is live. They approve it on /account first.",
  owner_approved: "The owner already approved this site for search. Nothing to do.",
  qa_blocked: "The QA gate blocks the published pages. Approve is disabled while any blocker is open.",
  unavailable: "The approval could not be written (0057 not applied, or the write failed). Nothing changed.",
};

const RESULT: Readonly<Record<string, string>> = {
  approved: "Recorded. This does not list the site. The owner can approve it on /account while the listing switch is on.",
  revoked: "Revoked. Every page is noindex again, and sitemap.xml is gone. robots.txt still allows crawling so search engines can read the noindex.",
  not_approved: "Nothing changed. Indexing was not approved for this site.",
  revoke_failed: "The revoke could not be written. The site may still be indexable. Try again.",
  confirm_mismatch: "Nothing changed. The slug you typed did not match.",
};

/** The result line for `?idx=`, or null. Refusals read their code's line. */
export function indexingBanner(idx: string | string[] | undefined): string | null {
  if (typeof idx !== "string") return null;
  if (idx.startsWith("refused_")) {
    const code = idx.slice("refused_".length) as IndexApproveRefusal;
    return code in INDEX_REFUSAL_TEXT ? `Not approved. ${INDEX_REFUSAL_TEXT[code]}` : null;
  }
  return RESULT[idx] ?? null;
}

/** The manual steps the page lists beside Revoke. Search Console has no API call we make. */
export const REVOKE_MANUAL_STEPS: readonly string[] = [
  "In Google Search Console, open the site's property and remove the sitemap at /sitemap.xml.",
  "If the site already has indexed pages, submit a removal request for the site's address in Search Console.",
];

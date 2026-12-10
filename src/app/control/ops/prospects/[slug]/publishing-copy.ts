import type { ReadinessCode } from "@/app/_lib/publish/outreach";
import type { OperatorUnpublishCause } from "@/app/_lib/publish/publish";

/**
 * The words on the Publishing block (issue #98): one line per readiness
 * code, the result line each Publish or Take offline lands on (`?pub=`), and
 * the two Take offline reasons. Operator-facing only. A `.ts` module so the
 * screenshot script and the tests read the same strings the page does.
 */

export const READINESS_TEXT: Readonly<Record<ReadinessCode, string>> = {
  sample: "This is a sample site. Samples never publish.",
  launch_hold: "Launch hold is on. PUBLISH_LIVE is false, so nothing publishes.",
  already_live: "The site is already public.",
  unavailable: "The tenant is closed, or its status, plan or pause could not be read.",
  owner_claimed: "An owner has claimed this business. Only the owner's own review can publish it now.",
  takedown_requested: "The business asked us to take this site down. It does not go back up unless the owner buys it.",
  plan_not_active: "No active plan.",
  test_mode: "The plan is in Stripe test mode.",
  plan_paused: "The plan is paused in Stripe.",
  facts_unconfirmed: "The owner has not confirmed the facts.",
  no_site: "No stored site to publish.",
  facts_changed: "The facts changed after the site was built. Regenerate first.",
  no_phone: "No 10 digit US phone number in the facts. Launch is call-only (#54).",
  outreach_proof: "The record carries reviews or a rating. An outreach site shows neither.",
  owner_photos: "The site shows owner photos. An outreach site cannot.",
  review_needed: "The owner has not reviewed the pages.",
  review_stale: "The owner's review is for an older version of the pages.",
  qa_blocked: "The QA gate blocks the published pages.",
};

export const TAKE_OFFLINE_REASONS: Readonly<Record<OperatorUnpublishCause, string>> = {
  operator_hold: "We are holding it (our decision)",
  owner_takedown_request: "The business asked us to take it down",
};

const RESULT: Readonly<Record<string, string>> = {
  published_outreach: "Published as an outreach site. It serves on its public address with the take-down notice at the bottom.",
  published_owner: "Published through the owner's review. It serves on its public address.",
  confirm_mismatch: "Nothing changed. The slug you typed did not match.",
  not_live: "Nothing changed. The site was not live.",
  offline_failed: "The site could not be taken offline. Its status write failed. Try again.",
  offline_operator_hold: "Taken offline. The public address now asks for the share link. Billing was not touched.",
  offline_owner_takedown_request:
    "Taken offline at the business's request. The public address now asks for the share link, billing was not touched, and its open take-down requests are closed.",
  // Issue #251: Take offline on a site that was already offline (paused).
  recorded_operator_hold: "Recorded. The site was already offline; it stays offline when the plan resumes. Billing was not touched.",
  recorded_owner_takedown_request:
    "Recorded at the business's request. The site was already offline; it stays offline when the plan resumes, billing was not touched, and its open take-down requests are closed.",
  failed: "The publish stopped before it started: the plan could not be read. Nothing changed.",
};

/** Issue #41: what the one read of the public address saw after a publish. Operator-facing only; sent only when it was not a 200. */
const LIVE_CHECK_TEXT: Readonly<Record<string, string>> = {
  gated: "The public address still redirects to the share-link gate. Check the tenant's status and plan before telling the owner it is live.",
  not_200: "The public address did not answer 200. Open it and check before telling the owner it is live.",
  unreachable: "The public address could not be reached from here. Open it and check before telling the owner it is live.",
};

/** A table's own line for a query value, never an inherited one such as `constructor` (#41 review). */
function own(table: Readonly<Record<string, string>>, key: string): string | null {
  return Object.hasOwn(table, key) ? (table[key] ?? null) : null;
}

/** The result line for `?pub=`, or null. Refusals read their code's line. */
export function publishingBanner(pub: string | string[] | undefined, requests?: string | string[], live?: string | string[]): string | null {
  const v = Array.isArray(pub) ? pub[0] : pub;
  if (!v) return null;
  if (v.startsWith("refused_")) {
    const why = own(READINESS_TEXT, v.slice("refused_".length));
    return why ? `Not published. ${why}` : null;
  }
  const line = own(RESULT, v);
  const l = Array.isArray(live) ? live[0] : live;
  const liveLine = l ? own(LIVE_CHECK_TEXT, l) : null;
  if (line && v.startsWith("published_") && liveLine) return `${line} ${liveLine}`;
  const r = Array.isArray(requests) ? requests[0] : requests;
  if (line && r === "failed") return `${line.replace(" and its open take-down requests are closed.", ".")} Its open take-down requests could not be closed; close them by hand.`;
  return line;
}

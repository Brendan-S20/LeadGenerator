import type { ApproveResult, WithdrawResult } from "@/app/_lib/ops/photo-write";

/**
 * The /ops/uploads banners for an approve or a withdraw, keyed by the result
 * `applyPhotoWrite` puts on its redirect (`?approve=<result>`,
 * `?withdraw=<result>`). Operator truth: each one says what actually happened,
 * so an approval whose promote refused never reads as a photo on the site.
 *
 * Typed as a full Record over the result unions, so a new promote refusal in
 * `src/app/_lib/photos/promote.ts` fails the typecheck until it has a banner.
 * An unknown key renders no banner, as the mint banners do.
 */

const NOT_UP = "Approved and recorded. The photo is not on the site yet:";

export const APPROVE_BANNER: Readonly<Record<ApproveResult, string>> = {
  promoted: "Approved and published. The photo is on the site and the owner was emailed.",
  promoted_unnotified:
    "Approved and published. The photo is on the site, but the email telling the owner did not send. It stays unsent, and on the unsent-notice alert, until the next photo promote for this tenant sends it.",
  not_placed: `${NOT_UP} the site has no open place for it right now (a before photo waits for its after, or its slot is taken).`,
  skipped_grant_revoked: "Approved and recorded. The photo is not on the site: the owner's consent for it has been revoked.",
  skipped_variants_missing: `${NOT_UP} its resized copies could not be read from storage. It goes up with the next photo promote for this tenant.`,
  skipped_not_in_pack: "Approved and recorded. The photo is not on the site: its slot is not part of this site's industry pack.",
  no_email_sender: `${NOT_UP} no email sender is configured.`,
  no_reply_to: `${NOT_UP} no watched reply-to inbox is configured.`,
  no_recipient: `${NOT_UP} the tenant has no account email address to tell.`,
  no_site_link: `${NOT_UP} no link to the site can be made (the preview secret is not set).`,
  no_served_site: "Approved and recorded. No site is served yet, so the photo goes up with the next generation.",
  no_inputs: `${NOT_UP} the served site was stored before its inputs, so it cannot be rebuilt without a model. Regenerate it first.`,
  inputs_changed: `${NOT_UP} the facts, proof or seed changed since the site was generated. Regenerate it first.`,
  variants_unreadable: `${NOT_UP} a photo already on the site cannot be read from storage, so the site was left as it was.`,
  unrequested_removal: `${NOT_UP} the rebuild would take down a photo the owner did not ask to remove, so the site was left as it was.`,
  owner_photo_below_floor: `${NOT_UP} a photo already on the site is under the size floor of its position, so the rebuild would drop it without the owner asking. The site was left as it was; the CLI output names the photo and the floor.`,
  owner_ledger_pending: `${NOT_UP} the live version's own owner photo change has action_log rows missing, and writing them failed, so the site was left as it was. Needs-attention on /ops names the photos promote re-run that finishes them.`,
  qa_failed: `${NOT_UP} the rebuilt site failed the QA gate. The failure is recorded beside the site, which was left as it was.`,
  stale: `${NOT_UP} another change to the site landed first, so nothing from this run went up.`,
  promote_error:
    "Approved, but the publish step stopped with an error. The photo is not on the site, and the operator audit row records that it stopped.",
  not_found: "Nothing was approved: this tenant has no photo with that id.",
  refused_rejected: "Nothing was approved: that photo was already rejected.",
  refused_withdrawn: "Nothing was approved: that photo was withdrawn.",
  refused_grant_revoked: "Nothing was approved: the owner's consent for that photo has been revoked.",
};

const FRAME_STAYS =
  "Withdrawn and the stored photo deleted, but the site was not rebuilt without it, so its frame stays on the page and the image no longer loads:";

export const WITHDRAW_BANNER: Readonly<Record<WithdrawResult, string>> = {
  removed: "Withdrawn. The stored photo is deleted, it is off the site, and the owner was emailed.",
  removed_unnotified:
    "Withdrawn. The stored photo is deleted and it is off the site, but the email telling the owner did not send. It stays unsent, and on the unsent-notice alert, until the next photo promote for this tenant sends it.",
  not_on_site: "Withdrawn. The stored photo is deleted. It was not on the site, so the site did not change.",
  withdrawn_nothing_served: "Withdrawn. The stored photo is deleted. No site is served yet, so nothing else changed.",
  still_on_site:
    "Withdrawn and the stored photo deleted, but the rebuilt site still draws it and the image no longer loads. Check the served site.",
  no_email_sender: `${FRAME_STAYS} no email sender is configured.`,
  no_reply_to: `${FRAME_STAYS} no watched reply-to inbox is configured.`,
  no_recipient: `${FRAME_STAYS} the tenant has no account email address to tell.`,
  no_site_link: `${FRAME_STAYS} no link to the site can be made (the preview secret is not set).`,
  no_served_site: "Withdrawn. The stored photo is deleted. No site is served yet, so nothing else changed.",
  no_inputs: `${FRAME_STAYS} the served site was stored before its inputs, so it cannot be rebuilt without a model.`,
  inputs_changed: `${FRAME_STAYS} the facts, proof or seed changed since the site was generated.`,
  variants_unreadable: `${FRAME_STAYS} another photo on the site cannot be read from storage.`,
  unrequested_removal: `${FRAME_STAYS} the rebuild would also take down a photo the owner did not ask to remove.`,
  owner_photo_below_floor: `${FRAME_STAYS} another photo on the site is under the size floor of its position, so the rebuild would also drop it without the owner asking.`,
  owner_ledger_pending: `${FRAME_STAYS} the live version's own owner photo change has action_log rows missing, and writing them failed. Needs-attention on /ops names the photos promote re-run that finishes them.`,
  qa_failed: `${FRAME_STAYS} the rebuilt site failed the QA gate. The failure is recorded beside the site.`,
  stale: `${FRAME_STAYS} another change to the site landed first.`,
  promote_error: `${FRAME_STAYS} the rebuild stopped with an error, and the operator audit row records that it stopped.`,
  promote_error_off_site:
    "Withdrawn. The stored photo is deleted and it was not on the site, but the site rebuild stopped with an error, and the operator audit row records that it stopped.",
  not_found: "Nothing was withdrawn: this tenant has no photo with that id.",
};

function lookup<K extends string>(table: Readonly<Record<K, string>>, key: unknown): string | null {
  if (typeof key !== "string" || !Object.hasOwn(table, key)) return null;
  return table[key as K];
}

/** The approve banner for a `?approve=` value, or null for none or an unknown one. */
export function approveBanner(key: unknown): string | null {
  return lookup(APPROVE_BANNER, key);
}

const SLOT_ID = /^[a-z][a-z0-9_]{0,39}$/;

const WHERE: Readonly<Record<string, string>> = {
  pair: "in the before and after pair",
  hero: "as the main photo at the top of the page",
  page: "on the page",
  site: "on the site",
};

/** One query value as a string, or undefined; a repeated parameter counts as none. */
const one = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

/**
 * The second line of an approve banner (issue #66, the read-only review of
 * 2026-11-15): what the promote actually placed, from the redirect's `slot=`,
 * `placed=` and `added=` (`approvePlacementQuery` in
 * `src/app/_lib/ops/photo-write.ts`). It names the photo's slot and where it
 * went, and any other photo the same promote put up (the other half of a pair
 * the approval completed); or, when nothing was placed, says so for that slot,
 * beside the first line's reason. Null when the redirect carries no placement,
 * so an older link shows the first line alone. Unknown or malformed values
 * are left out, never echoed.
 */
export function approvePlacementLine(q: { approve?: unknown; slot?: unknown; placed?: unknown; added?: unknown }): string | null {
  if (approveBanner(q.approve) === null) return null;
  const placed = one(q.placed);
  if (placed === undefined) return null;
  const slotValue = one(q.slot);
  const slot = slotValue !== undefined && SLOT_ID.test(slotValue) ? slotValue : null;
  const name = slot ? `photo ${slot}` : "this photo";
  if (placed === "none") return `Nothing was placed on the site for ${name}.`;
  const where = Object.hasOwn(WHERE, placed) ? WHERE[placed] : null;
  if (where === null) return null;
  const others = (one(q.added) ?? "")
    .split(",")
    .filter((x) => SLOT_ID.test(x) && x !== slot);
  const also = others.length > 0 ? ` The same promote also put up ${others.map((x) => `photo ${x}`).join(" and ")}.` : "";
  return `Placed: ${name}, ${where}.${also}`;
}

/** The withdraw banner for a `?withdraw=` value, or null for none or an unknown one. */
export function withdrawBanner(key: unknown): string | null {
  return lookup(WITHDRAW_BANNER, key);
}

/**
 * The operator's warning that a console write landed without its ops_audit row
 * (INV-28 clause 5 amendment, condition 2; `withAuditFlag` in
 * `src/app/_lib/ops/write-audit.ts` appends `audit=failed` to the redirect).
 * The writers add the flag only after a write was recorded, so the first clause
 * is true whenever it shows. It sits beside the outcome banner, never in place
 * of it: the operator sees what happened to the site AND that nobody's name is
 * on it in the audit trail. Some outcome lines on /ops/uploads (a promote that
 * threw, `photo=failed`) say the audit row records the stop; this one overrides
 * them when the row did not land, and says so. Shared by /ops/uploads and
 * /ops/stock.
 */
export const AUDIT_FAILED_BANNER =
  "A change was made, but its operator audit row did not save. The audit trail does not show this change or who made it, whatever any other line on this page says. Record what you did in the journal.";

/**
 * The audit banner for an `?audit=` value, or null. Shows for `failed`, also
 * when the parameter repeats, because a missing accountability row is the one
 * case where a false alarm costs less than a silent miss. Anything else renders
 * nothing.
 */
export function auditFailedBanner(value: unknown): string | null {
  const values: readonly unknown[] = Array.isArray(value) ? value : [value];
  return values.includes("failed") ? AUDIT_FAILED_BANNER : null;
}

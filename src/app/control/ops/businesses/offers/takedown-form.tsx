import type { SiteOfferRow } from "@/lib/providers/db";
import { TAKEDOWN_NOTE_MAX, TAKEDOWN_REASONS, TAKEDOWN_REASON_OPS_LABEL } from "@/app/_lib/site-offers/takedown";
import type { OfferTakedownResult } from "@/app/_lib/ops/offer-write";

/**
 * Issue #211: the Take down control on /ops/businesses/offers, one per offer,
 * drawn only for a write-capable named session. It posts to `/ops/offers/act`
 * with the typed slug, a reason from the fixed list, an optional note (needed
 * for "other"), and the offer's `updatedAt`, so a newer offer the operator has
 * not seen is never taken down. Pure, for the tests.
 */

export const TAKEDOWN_CSS = `
.ops-takedown summary{cursor:pointer;font-weight:800;color:var(--np-danger)}
.ops-takedown form{display:grid;gap:8px;margin:8px 0 0;max-width:360px}
.ops-takedown label{display:grid;gap:4px;font-weight:700;font-size:13px}
.ops-takedown input[type=text],.ops-takedown select{min-height:40px;padding:0 10px;border:2px solid var(--np-line);border-radius:var(--np-radius-s);font:inherit}
.ops-takedown button{justify-self:start;min-height:40px;padding:0 14px;border:2px solid var(--np-danger);border-radius:var(--np-radius-s);
  background:var(--np-danger);color:#fff;font:inherit;font-weight:800;cursor:pointer}
.ops-offer-banner{margin:0 0 12px;font-weight:700;line-height:1.45}
.ops-offer-audit{margin:0 0 12px;padding:10px 12px;border-left:4px solid var(--np-danger);font-weight:700;line-height:1.45}
`;

const RESULT_LINE: Readonly<Record<OfferTakedownResult, string>> = {
  done: "Offer taken down. The site stops showing it on its next page load. The owner sees a note in their account; nothing was emailed or texted.",
  confirm_mismatch: "Nothing was taken down: the typed slug did not match.",
  need_reason: "Nothing was taken down: pick a reason.",
  need_note: "Nothing was taken down: for Other, write a note on one line (up to 300 characters).",
  none: "Nothing was taken down: that business has no offer stored now.",
  changed: "Nothing was taken down: the owner saved a different offer since this page loaded. Look at the new one first.",
  failed: "Nothing was taken down: the offer store failed and the offer is still there. The attempt is logged. Try again.",
  unknown: "We could not tell whether the offer came down: the offer store failed twice. Check the list before trying again; the owner was not told.",
};

/** The banner for `?takedown=`, from fixed copy only. */
export function takedownResultLine(value: unknown): string | null {
  return typeof value === "string" && Object.hasOwn(RESULT_LINE, value) ? RESULT_LINE[value as OfferTakedownResult] : null;
}

export function OfferTakedownForm({ offer, csrf }: { offer: Pick<SiteOfferRow, "slug" | "updatedAt">; csrf: string }) {
  const id = `td-${offer.slug}`;
  return (
    <details className="ops-takedown">
      <summary>Take down</summary>
      <form action="/ops/offers/act" method="post">
        <input type="hidden" name="action" value="takedown" />
        <input type="hidden" name="slug" value={offer.slug} />
        <input type="hidden" name="offerUpdatedAt" value={offer.updatedAt} />
        <input type="hidden" name="csrf" value={csrf} />
        <label htmlFor={`${id}-reason`}>
          Reason (the owner sees a plain line for it)
          <select id={`${id}-reason`} name="reason" required defaultValue="">
            <option value="" disabled>
              Pick one
            </option>
            {TAKEDOWN_REASONS.map((r) => (
              <option key={r} value={r}>
                {TAKEDOWN_REASON_OPS_LABEL[r]}
              </option>
            ))}
          </select>
        </label>
        <label htmlFor={`${id}-note`}>
          Note for the log (the owner never sees it)
          <input id={`${id}-note`} type="text" name="note" maxLength={TAKEDOWN_NOTE_MAX} autoComplete="off" />
        </label>
        <label htmlFor={`${id}-typed`}>
          Type <code>{offer.slug}</code> to confirm
          <input id={`${id}-typed`} type="text" name="typedSlug" autoComplete="off" autoCapitalize="none" spellCheck={false} required />
        </label>
        <button type="submit">Take this offer down</button>
      </form>
    </details>
  );
}

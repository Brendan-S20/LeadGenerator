import { selectDataBackend } from "@/app/_lib/data-backend";
import { postgresLifecycleLedger, type SiteOfferRow, type SiteOffersTable } from "@/lib/providers/db";

/**
 * Issue #211, Terms §5 ("We may refuse an offer or take it down"): ops takes
 * down one tenant's posted offer from /ops/businesses/offers.
 *
 * WHAT A TAKEDOWN IS. The tenant's one `site_offers` row is deleted, the same
 * delete the owner's own "Take it down now" runs, so the serve path (which
 * reads the row on every request, `activeOfferFor`) stops drawing the banner
 * and the hero coupon on the next render. No migration: the record of the
 * takedown is the one `ops_audit` row the console writer adds (0014, append
 * only), naming the operator (`operator_id`), the time (`at`), the tenant
 * (`target`), and in `detail` the offer as it stood, the reason code and the
 * operator's note.
 *
 * WHAT THE OWNER SEES. On /account, My site, a note that ops took the offer
 * down, when, and the fixed owner line for the reason code, with the form to
 * post a corrected one. The operator's free-text note and name are never
 * shown to the owner. On screen only: nothing is emailed, texted or sent.
 * The note shows for `NOTICE_DAYS` after the takedown, until the owner posts
 * a newer offer.
 */

/** The ops_audit action label for one takedown. */
export const OFFER_TAKEDOWN_AUDIT = "site_offer.takedown";

/**
 * The ops_audit action label for an attempt that did not confirm a removal
 * (the delete threw and the offer was still there, replaced, or unreadable).
 * Logged for ops only: the owner's notice never reads it.
 */
export const OFFER_TAKEDOWN_FAILED_AUDIT = "site_offer.takedown_failed";

/** How long the owner's note stays up after a takedown with no newer offer. */
export const NOTICE_DAYS = 30;

/** The operator's note: one line, logged only, never shown to the owner. */
export const TAKEDOWN_NOTE_MAX = 300;

export const TAKEDOWN_REASONS = ["claim", "wording", "terms", "other"] as const;
export type TakedownReason = (typeof TAKEDOWN_REASONS)[number];

export function isTakedownReason(value: unknown): value is TakedownReason {
  return typeof value === "string" && (TAKEDOWN_REASONS as readonly string[]).includes(value);
}

/** The operator's label for each reason, on the /ops form. */
export const TAKEDOWN_REASON_OPS_LABEL: Readonly<Record<TakedownReason, string>> = {
  claim: "A claim we cannot confirm (amount off, regular price, guarantee)",
  wording: "Wording that could mislead a customer",
  terms: "Against the Terms for offers",
  other: "Other (say why in the note)",
};

/** The owner's line for each reason, fixed copy only. */
export const TAKEDOWN_REASON_OWNER_LINE: Readonly<Record<TakedownReason, string>> = {
  claim: "It made a claim we could not confirm, such as an amount off or a regular price.",
  wording: "Its wording could mislead a customer.",
  terms: "It did not follow our Terms for offers.",
  other: "It needed a change before it could stay on your site.",
};

/** One ops_audit row as the owner's read gets it back (no operator id is ever selected). */
export interface TakedownLedgerRow {
  readonly action: string;
  readonly target: string | null;
  readonly detail: Readonly<Record<string, unknown>> | null;
  readonly at: string;
}

/** The read half of ops_audit this note needs; `postgresLifecycleLedger` is the postgres one. */
export interface TakedownLedger {
  list(input: { readonly actions: readonly string[]; readonly target?: string; readonly since: Date }): Promise<readonly TakedownLedgerRow[]>;
}

let installed: TakedownLedger | null | undefined;

/** Tests install a ledger; null returns to the default. */
export function installTakedownLedgerForTests(ledger: TakedownLedger | null): void {
  installed = ledger ?? undefined;
}

/**
 * The ops_audit reader, or null in files mode (no named operators, so no
 * takedowns). Built lazily so a build or a files-mode process never builds a
 * database client.
 */
export function takedownLedger(env: Readonly<Record<string, string | undefined>> = process.env): TakedownLedger | null {
  if (installed !== undefined) return installed;
  try {
    return selectDataBackend(env) === "postgres" ? postgresLifecycleLedger() : null;
  } catch {
    return null;
  }
}

/** What the takedown row records about the offer it took down. */
export interface TakenDownOffer {
  readonly offerText: string;
  readonly price: string | null;
  readonly terms: string | null;
  readonly startsOn: string;
  readonly endsOn: string;
  /** The offer row's `updated_at`, which names this exact save of the offer. */
  readonly offerUpdatedAt: string;
}

export function takenDownOfferOf(row: SiteOfferRow): TakenDownOffer {
  return {
    offerText: row.offerText,
    price: row.price,
    terms: row.terms,
    startsOn: row.startsOn,
    endsOn: row.endsOn,
    offerUpdatedAt: row.updatedAt,
  };
}

export type OfferTakedownNotice =
  | { readonly kind: "down"; readonly at: string; readonly reason: TakedownReason; readonly offerText: string | null }
  | { readonly kind: "corrected"; readonly at: string };

/**
 * The owner's note for `slug`, or null: the latest takedown in the last
 * `NOTICE_DAYS`, read for this tenant only (`target` is the slug). Only a row
 * that records a confirmed removal (`removed: true`) counts. "corrected" once
 * the owner has saved a newer offer. If the save that row names is still
 * stored, nothing came down and there is no note. A failed read is null: the
 * note is information, and a read failure never fails /account.
 */
export async function offerTakedownNotice(
  slug: string,
  deps: { readonly ledger: TakedownLedger | null; readonly store: SiteOffersTable; readonly now?: Date },
): Promise<OfferTakedownNotice | null> {
  if (deps.ledger === null) return null;
  const now = deps.now ?? new Date();
  try {
    const rows = await deps.ledger.list({
      actions: [OFFER_TAKEDOWN_AUDIT],
      target: slug,
      since: new Date(now.getTime() - NOTICE_DAYS * 86_400_000),
    });
    const latest = [...rows].reverse().find((r) => r.action === OFFER_TAKEDOWN_AUDIT && r.target === slug && r.detail?.removed === true);
    if (!latest) return null;
    const offer = latest.detail?.offer as { offerText?: unknown; offerUpdatedAt?: unknown } | undefined;
    const current = await deps.store.get(slug);
    // Backstop: the very save the row names is still up, so the site still shows it. Say nothing.
    if (current && typeof offer?.offerUpdatedAt === "string" && current.updatedAt === offer.offerUpdatedAt) return null;
    if (current && Date.parse(current.updatedAt) > Date.parse(latest.at)) return { kind: "corrected", at: latest.at };
    const reason = latest.detail?.reason;
    return {
      kind: "down",
      at: latest.at,
      reason: isTakedownReason(reason) ? reason : "other",
      offerText: typeof offer?.offerText === "string" ? offer.offerText : null,
    };
  } catch {
    return null;
  }
}

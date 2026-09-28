import { selectDataBackend, storeDb, type DataBackend } from "@/app/_lib/data-backend";
import { loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { receiptIsTest } from "@/app/_lib/billing/receipts";
import { isTierId, tierById, type Tier, type TierId } from "@/lib/providers/billing";
import type { SubscriptionState } from "@/app/_lib/billing/state";
import { reviewTablesFor } from "@/app/_lib/photos/wiring";
import type { OwnerMediaRow, OwnerReviewStatus } from "@/app/_lib/photos/tables";
import type { SitePhotoActionRow } from "@/app/_lib/photos/review-tables";
import type { StockMediaRow } from "@/lib/providers/db/types";

/**
 * The per-tenant detail extras: what the prospect detail page pulls together
 * beyond the crawl candidates it already showed. One business's subscription,
 * its photos (owner uploads and placed stock), and its `action_log` rows of
 * class `site_photos`.
 *
 * Every read is tenant scoped by construction: `loadSubscription(slug)`,
 * `ownerReview.listByStatus(slug, ...)`, `siteActions.listBySlug(slug)`, and
 * `stockMedia.listBySlug(slug)`. None is a cross-tenant `listForOps`, so this
 * loader is a plain per-slug read behind the operator gate, not a fence
 * crossing.
 *
 * A reader only, no write path: the console adds no photo review or billing
 * control this slice (INV-28 clause 5). The links this feeds the page point at
 * read-only viewers; the acting verb is the CLI, shown as text.
 */

const OWNER_STATUSES: readonly OwnerReviewStatus[] = ["pending", "approved", "rejected", "withdrawn"];

/** A thumbnail-bearing owner photo row, trimmed to what the page renders. */
export interface OwnerPhotoView {
  readonly mediaId: string;
  readonly slot: string;
  readonly altText: string;
  readonly width: number;
  readonly height: number;
  readonly reviewStatus: OwnerReviewStatus;
  readonly reviewedBy: string | null;
  readonly reviewedAt: string | null;
  readonly createdAt: string;
}

/** A placed stock photo row, trimmed to what the page renders. */
export interface StockPlacementView {
  readonly mediaId: string;
  readonly slot: string;
  readonly altText: string;
  readonly attribution: string | null;
  readonly photographerName: string;
}

export interface SubscriptionDetail {
  readonly state: SubscriptionState;
  readonly tier: TierId | null;
  readonly tierName: string | null;
  readonly priceUsd: number | null;
  readonly ownerEmail: string | null;
  readonly claimedAt: string | null;
  readonly startedAt: string | null;
  readonly currentPeriodEnd: string | null;
  readonly canceledAt: string | null;
  readonly publishedAt: string | null;
  /** True when the record itself says the money was test money. Never inferred. */
  readonly test: boolean;
}

export interface TenantExtras {
  readonly backend: DataBackend;
  readonly subscription: SubscriptionDetail;
  readonly ownerPhotos: readonly OwnerPhotoView[];
  /** Null in files mode: the stock library is database only (no rows to read). */
  readonly stockPhotos: readonly StockPlacementView[] | null;
  readonly actions: readonly SitePhotoActionRow[];
}

export interface TenantExtrasDeps {
  readonly backend?: DataBackend;
  readonly ownerByStatus?: (slug: string, status: OwnerReviewStatus) => Promise<OwnerMediaRow[]>;
  readonly siteActions?: (slug: string) => Promise<SitePhotoActionRow[]>;
  readonly stockBySlug?: (slug: string) => Promise<StockMediaRow[]>;
  readonly subscription?: (slug: string) => Promise<SubscriptionRecord>;
}

function safeTier(id: TierId | null): Tier | null {
  if (id === null) return null;
  return isTierId(id) ? tierById(id) : null;
}

function isTestRecord(record: SubscriptionRecord): boolean {
  if (record.receipts.some(receiptIsTest)) return true;
  return typeof record.activeSessionId === "string" && record.activeSessionId.startsWith("cs_test");
}

export async function loadTenantExtras(slug: string, deps: TenantExtrasDeps = {}): Promise<TenantExtras> {
  const backend = deps.backend ?? selectDataBackend();
  // Resolved once, only when a default is actually needed, so an all-deps test
  // never reaches the wiring.
  const review = () => reviewTablesFor(backend);
  const ownerByStatus = deps.ownerByStatus ?? ((s: string, status: OwnerReviewStatus) => review().ownerReview.listByStatus(s, status));
  const siteActions = deps.siteActions ?? ((s: string) => review().siteActions.listBySlug(s));
  const stockBySlug =
    deps.stockBySlug ?? (backend === "postgres" ? (s: string) => storeDb().stockMedia.listBySlug(s) : null);
  const loadSub = deps.subscription ?? ((s: string) => loadSubscription(s));

  const record = await loadSub(slug);
  const tier = safeTier(record.tier);
  const subscription: SubscriptionDetail = {
    state: record.state,
    tier: record.tier,
    tierName: tier?.name ?? null,
    priceUsd: tier?.priceUsd ?? null,
    ownerEmail: record.ownerEmail,
    claimedAt: record.claimedAt,
    startedAt: record.startedAt,
    currentPeriodEnd: record.currentPeriodEnd,
    canceledAt: record.canceledAt,
    publishedAt: record.publishedAt,
    test: isTestRecord(record),
  };

  const owner: OwnerMediaRow[] = [];
  for (const status of OWNER_STATUSES) owner.push(...(await ownerByStatus(slug, status)));
  const ownerPhotos: OwnerPhotoView[] = owner
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    .map((m) => ({
      mediaId: m.id,
      slot: m.slot,
      altText: m.altText,
      width: m.width,
      height: m.height,
      reviewStatus: m.reviewStatus,
      reviewedBy: m.reviewedBy,
      reviewedAt: m.reviewedAt,
      createdAt: m.createdAt,
    }));

  let stockPhotos: StockPlacementView[] | null = null;
  if (stockBySlug) {
    const rows = await stockBySlug(slug);
    stockPhotos = rows.map((m) => ({
      mediaId: m.id,
      slot: m.slot,
      altText: m.altText,
      attribution: m.attribution,
      photographerName: m.photographerName,
    }));
  }

  const actions = [...(await siteActions(slug))].sort((a, b) => b.performedAt.localeCompare(a.performedAt) || b.id.localeCompare(a.id));

  return { backend, subscription, ownerPhotos, stockPhotos, actions };
}

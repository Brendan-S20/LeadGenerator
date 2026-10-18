import { selectDataBackend, storeDb, type DataBackend } from "@/app/_lib/data-backend";
import { loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { receiptIsTest } from "@/app/_lib/billing/receipts";
import { isTierId, tierById, type Tier, type TierId } from "@/lib/providers/billing";
import type { SubscriptionState } from "@/app/_lib/billing/state";
import { reviewTablesFor } from "@/app/_lib/photos/wiring";
import type { OwnerMediaRow, OwnerReviewStatus } from "@/app/_lib/photos/tables";
import type { SitePhotoActionRow } from "@/app/_lib/photos/review-tables";
import type { StockMediaRow } from "@/lib/providers/db/types";
import type { PracticeArea } from "@/lib/schemas/site";
import { PRACTICE_AREA_LABELS } from "@/app/_lib/accounts/fact-confirm-copy";
import { loadProspect } from "@/app/_lib/sites/store";
import { PRACTICE_AREA_AUDIT_ACTION, verifiedSourceOf } from "@/app/_lib/sites/practice-area-sources";
import { publishStore, type PublishStore } from "@/app/_lib/publish/store";
import type { PublishEventRow, PublishReviewRow, TenantStatus } from "@/lib/providers/db/types";
import { lifecycleLedger, type LifecycleLedger } from "./customer-write";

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

/**
 * The practice area on record (compliance kk31, recommended): the approved
 * value label, or null when none is set, and what the import that set this
 * value recorded in ops_audit (`prospect.practice_area`): the source by name
 * from the closed list, the operator, and when. Names only, never page
 * content.
 */
export interface PracticeAreaView {
  readonly label: string | null;
  readonly audit:
    | { readonly kind: "recorded"; readonly source: string | null; readonly operator: string | null; readonly at: string }
    | { readonly kind: "none" }
    | { readonly kind: "not_modeled" }
    | { readonly kind: "unread" };
}

export interface TenantExtras {
  readonly backend: DataBackend;
  /** Always set by `loadTenantExtras`; optional only so a hand-built view (scripts/screenshot-ops.tsx) still compiles. */
  readonly practiceArea?: PracticeAreaView;
  readonly subscription: SubscriptionDetail;
  readonly ownerPhotos: readonly OwnerPhotoView[];
  /** Null in files mode: the stock library is database only (no rows to read). */
  readonly stockPhotos: readonly StockPlacementView[] | null;
  readonly actions: readonly SitePhotoActionRow[];
  /** ADR-0034. Optional only so a hand-built view still compiles; `loadTenantExtras` always sets it. */
  readonly publishing?: PublishingView;
}

export type PublishingView =
  | {
      readonly kind: "read";
      readonly status: TenantStatus;
      readonly publishedAt: string | null;
      readonly last: Pick<PublishEventRow, "action" | "result" | "rules" | "actor" | "at"> | null;
      readonly review: Pick<PublishReviewRow, "accountId" | "ownerEmail" | "siteRef" | "confirmedAt"> | null;
    }
  /** The store could not be read (postgres before 0032 is applied, a read error). */
  | { readonly kind: "unread" };

export interface TenantExtrasDeps {
  readonly backend?: DataBackend;
  readonly ownerByStatus?: (slug: string, status: OwnerReviewStatus) => Promise<OwnerMediaRow[]>;
  readonly siteActions?: (slug: string) => Promise<SitePhotoActionRow[]>;
  readonly stockBySlug?: (slug: string) => Promise<StockMediaRow[]>;
  readonly subscription?: (slug: string) => Promise<SubscriptionRecord>;
  /** The practice area on record. Defaults to the prospect store's facts. */
  readonly practiceArea?: (slug: string) => Promise<PracticeArea | null>;
  /** The ops_audit reader. Defaults to `lifecycleLedger()` (postgres only; null in files mode). */
  readonly ledger?: LifecycleLedger | null;
  /** The publish record. Defaults to `publishStore()`. */
  readonly publish?: PublishStore;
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

  const practiceArea = await practiceAreaView(slug, deps);
  const publishing = await publishingView(slug, deps.publish ?? publishStore());

  return { backend, subscription, ownerPhotos, stockPhotos, actions, practiceArea, publishing };
}

/**
 * ADR-0034: where the tenant stands on publishing, for the operator. The
 * last ledger row carries a refusal's code and its QA blocker rule ids, so
 * ops sees why a publish stopped. Rule ids only, never finding text.
 */
async function publishingView(slug: string, store: PublishStore): Promise<PublishingView> {
  try {
    const [state, last, review] = await Promise.all([store.state(slug), store.latestEvent(slug), store.latestReview(slug)]);
    return {
      kind: "read",
      status: state.status,
      publishedAt: state.publishedAt,
      last: last ? { action: last.action, result: last.result, rules: last.rules, actor: last.actor, at: last.at } : null,
      review: review ? { accountId: review.accountId, ownerEmail: review.ownerEmail, siteRef: review.siteRef, confirmedAt: review.confirmedAt } : null,
    };
  } catch {
    return { kind: "unread" };
  }
}

async function practiceAreaView(slug: string, deps: TenantExtrasDeps): Promise<PracticeAreaView> {
  const area = await (deps.practiceArea ?? (async (s: string) => (await loadProspect(s))?.facts.practiceArea ?? null))(slug);
  if (!area) return { label: null, audit: { kind: "none" } };
  const label = PRACTICE_AREA_LABELS[area];
  const ledger = deps.ledger !== undefined ? deps.ledger : lifecycleLedger();
  if (!ledger) return { label, audit: { kind: "not_modeled" } };
  let rows;
  try {
    rows = await ledger.list({ actions: [PRACTICE_AREA_AUDIT_ACTION], target: slug, since: new Date(0) });
  } catch {
    return { label, audit: { kind: "unread" } };
  }
  // The newest row that set this very value; an older row for another value says nothing about this one.
  const match = [...rows].reverse().find((r) => r.detail?.value === area);
  if (!match) return { label, audit: { kind: "none" } };
  const source = typeof match.detail?.source === "string" ? verifiedSourceOf(match.detail.source) : null;
  const operator = typeof match.detail?.operator === "string" && match.detail.operator.trim() !== "" ? match.detail.operator.trim() : null;
  return { label, audit: { kind: "recorded", source, operator, at: match.at } };
}

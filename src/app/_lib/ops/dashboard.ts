import { selectDataBackend, type DataBackend } from "@/app/_lib/data-backend";
import { reviewTablesFor } from "@/app/_lib/photos/wiring";
import type { SitePhotoActionRow } from "@/app/_lib/photos/review-tables";
import { collectOverview, type OpsOverview } from "./overview";
import { listProspects, type ProspectRow } from "./prospects";
import { listSubscriptions, type SubscriptionRow } from "./subscriptions";
import { listOutbox, type OutboxRow } from "./outbox";
import { collectOutboundStats, type OutboundStats, type OutboundStatsDeps } from "./outbound";
import { loadStockLibraryForOps, type StockLibraryView } from "./stock";
import { loadUploadsForOps, type PendingUploadsView } from "./uploads";
import { defaultOpsRoots, type OpsRoots } from "./roots";

/**
 * Everything the rebuilt Overview shows: KPI tiles, a needs-attention queue,
 * and a recent-activity feed, assembled from the same store readers the detail
 * pages use so a headline number and the list it summarizes cannot drift.
 *
 * Read only. Every figure is a store read; a figure a store does not model yet
 * is labeled, never shown as a zero that reads like a measurement (STATE.md's
 * standing rule about this console). Revenue is the clearest case: every
 * `ReceiptLine` is TEST money by type today, so real revenue is not modeled,
 * and the tile says so while still showing the committed test figure.
 *
 * The needs-attention queue is a surface, not an actuator (INV-28 clause 5,
 * ADR-0022 decision 2): each row names where an operator would look and the CLI
 * verb they would run, as text. The 36-hour unnotified `action_log` rows are
 * INV-2's obligation and B3's read surface; the alert delivery is a later task.
 */

/** INV-2: an operator must be reached about an unnotified action_log row within this window. */
export const UNNOTIFIED_ALERT_HOURS = 36;

const ACTIVITY_LIMIT = 15;

export interface RevenueView {
  /** False: real revenue is not modeled. Every receipt is TEST money by type. */
  readonly modeled: false;
  readonly activeCount: number;
  /** Sum of active subscriptions' tier prices. Test money, shown for context only. */
  readonly committedMonthlyTestUsd: number;
}

/** One row of the needs-attention queue. `cli` is text: this slice adds no control. */
export interface AttentionRow {
  readonly slug: string | null;
  readonly primary: string;
  readonly secondary: string;
  readonly at: string | null;
  /** A read-only view an operator can open, or null when there is none to link. */
  readonly href: string | null;
  /** The CLI verb that would act on this, shown as text (write controls are a later slice). */
  readonly cli: string;
}

export interface AttentionGroup {
  /** False when the backing store models nothing here in this backend (e.g. no stock library in files mode). */
  readonly modeled: boolean;
  readonly rows: readonly AttentionRow[];
}

export interface NeedsAttentionView {
  readonly stockPending: AttentionGroup;
  readonly ownerPending: AttentionGroup;
  readonly qaFailed: AttentionGroup;
  readonly unnotified: AttentionGroup;
  /** The sum of the four groups' row counts, for the tile and heading. */
  readonly total: number;
}

export type ActivityKind = "generation" | "generation_failed" | "owner_action" | "email";

export interface ActivityItem {
  readonly kind: ActivityKind;
  readonly at: string;
  readonly slug: string | null;
  readonly summary: string;
  readonly detail: string | null;
}

export interface DashboardView {
  readonly backend: DataBackend;
  readonly overview: OpsOverview;
  readonly activeSubscriptions: number;
  readonly revenue: RevenueView;
  readonly outbound: OutboundStats;
  /** null count means the metric is not modeled in this backend. */
  readonly stockPending: number | null;
  readonly ownerPending: number | null;
  readonly needsAttention: NeedsAttentionView;
  readonly activity: readonly ActivityItem[];
}

export interface DashboardDeps {
  readonly backend?: DataBackend;
  /** Cross-slug action_log read, composed from the per-slug tenant read. */
  readonly siteActionsFor?: (slug: string) => Promise<SitePhotoActionRow[]>;
  readonly stockLibrary?: () => Promise<StockLibraryView>;
  readonly uploads?: () => Promise<PendingUploadsView>;
  readonly outbound?: OutboundStatsDeps;
  readonly now?: () => Date;
}

function revenueFrom(subscriptions: readonly SubscriptionRow[]): RevenueView {
  const active = subscriptions.filter((s) => s.state === "active");
  const committedMonthlyTestUsd = active.reduce((sum, s) => sum + (s.priceUsd ?? 0), 0);
  return { modeled: false, activeCount: active.length, committedMonthlyTestUsd };
}

function stockRows(view: StockLibraryView): AttentionGroup {
  if (view.state !== "ready") return { modeled: false, rows: [] };
  const rows: AttentionRow[] = [];
  for (const pack of view.packs) {
    for (const subject of pack.subjects) {
      for (const photo of subject.photos) {
        if (photo.status !== "pending") continue;
        rows.push({
          slug: null,
          primary: `${pack.label}: ${subject.query}`,
          secondary: `refuse if: ${subject.rejectIf}`,
          at: null,
          href: "/ops/stock",
          cli: `npm run stock -- approve ${photo.id} --operator "First Last" --attest`,
        });
      }
    }
  }
  return { modeled: true, rows };
}

function ownerRows(view: PendingUploadsView): AttentionGroup {
  if (view.state !== "ready") return { modeled: false, rows: [] };
  const rows: AttentionRow[] = [];
  for (const tenant of view.tenants) {
    for (const photo of tenant.photos) {
      rows.push({
        slug: tenant.slug,
        primary: tenant.slug,
        secondary: `${photo.slot}, ${photo.width}x${photo.height}`,
        at: photo.createdAt,
        href: `/ops/prospects/${tenant.slug}`,
        cli: `npm run photo-link -- ${tenant.slug} --approve ${photo.mediaId} --operator "First Last"`,
      });
    }
  }
  return { modeled: true, rows };
}

function qaFailedRows(prospects: readonly ProspectRow[]): AttentionGroup {
  const rows = prospects
    .filter((p) => p.generation === "failed")
    .map((p) => ({
      slug: p.slug,
      primary: p.businessName ?? p.slug,
      secondary: p.failure?.error ?? "generation failed",
      at: p.failure?.at ?? null,
      href: `/ops/prospects/${p.slug}`,
      cli: "see docs/11: clear a qa_failed generation (supersede), then regenerate",
    }));
  return { modeled: true, rows };
}

async function unnotifiedRows(
  prospects: readonly ProspectRow[],
  siteActionsFor: (slug: string) => Promise<SitePhotoActionRow[]>,
  now: Date,
): Promise<AttentionGroup> {
  const cutoff = now.getTime() - UNNOTIFIED_ALERT_HOURS * 60 * 60 * 1000;
  const rows: AttentionRow[] = [];
  for (const prospect of prospects) {
    let actions: SitePhotoActionRow[];
    try {
      actions = await siteActionsFor(prospect.slug);
    } catch {
      continue;
    }
    for (const action of actions) {
      if (action.notifiedAt !== null) continue;
      if (Date.parse(action.performedAt) > cutoff) continue;
      rows.push({
        slug: action.slug,
        primary: action.slug,
        secondary: `${action.action}, unnotified since ${action.performedAt}`,
        at: action.performedAt,
        href: `/ops/prospects/${action.slug}`,
        cli: "INV-2 obligation: alert delivery is B3, a later task; surfaced here for now",
      });
    }
  }
  rows.sort((a, b) => (a.at ?? "").localeCompare(b.at ?? ""));
  return { modeled: true, rows };
}

function activityFrom(
  prospects: readonly ProspectRow[],
  outbox: readonly OutboxRow[],
  actions: readonly SitePhotoActionRow[],
): ActivityItem[] {
  const items: ActivityItem[] = [];

  for (const p of prospects) {
    if (p.generation === "ready" && p.finishedAt) {
      items.push({
        kind: "generation",
        at: p.finishedAt,
        slug: p.slug,
        summary: `Site generated for ${p.businessName ?? p.slug}`,
        detail: p.channel ? `channel ${p.channel}${p.qaPassed === false ? ", QA fail" : ""}` : null,
      });
    }
    if (p.generation === "failed" && p.failure) {
      items.push({
        kind: "generation_failed",
        at: p.failure.at,
        slug: p.slug,
        summary: `Generation failed for ${p.businessName ?? p.slug}`,
        detail: p.failure.error,
      });
    }
  }

  for (const a of actions) {
    items.push({
      kind: "owner_action",
      at: a.performedAt,
      slug: a.slug,
      summary: `${a.action} on ${a.slug}`,
      detail: a.notifiedAt ? `owner notified ${a.notifiedAt}` : "owner not yet notified",
    });
  }

  for (const m of outbox) {
    if (!m.sentAt) continue;
    items.push({
      kind: "email",
      at: m.sentAt,
      slug: null,
      summary: `${m.template} email to ${m.to}`,
      detail: m.error ? `unreadable: ${m.error}` : "transactional, credential-bearing links redacted",
    });
  }

  return items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, ACTIVITY_LIMIT);
}

export async function collectDashboard(roots: OpsRoots = defaultOpsRoots(), deps: DashboardDeps = {}): Promise<DashboardView> {
  const backend = deps.backend ?? selectDataBackend();
  const now = (deps.now ?? (() => new Date()))();

  const siteActionsFor =
    deps.siteActionsFor ?? ((slug: string) => reviewTablesFor(backend).siteActions.listBySlug(slug));

  const [overview, subscriptions, prospects, stockLibrary, uploads, outbound] = await Promise.all([
    collectOverview(roots),
    listSubscriptions(roots),
    listProspects(roots),
    (deps.stockLibrary ?? loadStockLibraryForOps)(),
    (deps.uploads ?? (() => loadUploadsForOps("pending")))(),
    collectOutboundStats({ backend, ...deps.outbound }),
  ]);

  const outbox = listOutbox(roots);

  // Gather site_photos action_log rows once, across every listed slug, for both
  // the activity feed and the unnotified queue. Composed from the per-slug
  // tenant read (there is no cross-tenant listForOps for action_log; see the
  // handback note). A per-slug read error skips that slug rather than blanking
  // the page.
  const actionsBySlug = new Map<string, SitePhotoActionRow[]>();
  for (const p of prospects) {
    try {
      actionsBySlug.set(p.slug, await siteActionsFor(p.slug));
    } catch {
      actionsBySlug.set(p.slug, []);
    }
  }
  const allActions = [...actionsBySlug.values()].flat();

  const stockPending = stockLibrary.state === "ready" ? stockLibrary.counts.pending : null;
  const ownerPending = uploads.state === "ready" ? uploads.total : null;

  const stockPendingGroup = stockRows(stockLibrary);
  const ownerPendingGroup = ownerRows(uploads);
  const qaGroup = qaFailedRows(prospects);
  const unnotifiedGroup = await unnotifiedRows(prospects, (slug) => Promise.resolve(actionsBySlug.get(slug) ?? []), now);

  const needsAttention: NeedsAttentionView = {
    stockPending: stockPendingGroup,
    ownerPending: ownerPendingGroup,
    qaFailed: qaGroup,
    unnotified: unnotifiedGroup,
    total:
      stockPendingGroup.rows.length + ownerPendingGroup.rows.length + qaGroup.rows.length + unnotifiedGroup.rows.length,
  };

  return {
    backend,
    overview,
    activeSubscriptions: overview.subscriptionsByState.active,
    revenue: revenueFrom(subscriptions),
    outbound,
    stockPending,
    ownerPending,
    needsAttention,
    activity: activityFrom(prospects, outbox, allActions),
  };
}

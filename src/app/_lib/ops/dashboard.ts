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
import { lifecycleLedger, lifecycleNeedsAttention, type LifecycleLedger } from "./customer-write";
import { rebuiltNoticesOwed } from "./rebuilt-notice-resend";
import { loadUnnotifiedForOps, perSlugUnnotifiedReader, postgresUnnotifiedReader, UNNOTIFIED_ALERT_HOURS, type UnnotifiedReader } from "./unnotified";
import { unnotifiedAlertReadiness } from "./unnotified-alert";
import { readServedSite } from "@/app/_lib/sites/store";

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
 * ADR-0022 decision 2): each row names where an operator would look and what
 * would act on it, as text or a plain GET link to a confirm page; nothing here
 * posts. Six groups: stock and owner photos pending review, generations in
 * qa_failed, lifecycle notices owed (slice 6d, L5 and L6; the L10 list),
 * site_rebuilt notices owed (compliance condition G2), and the 36-hour
 * unnotified `action_log` rows (INV-2, B3). The last reads the same loader as
 * the 6-hourly alert (`./unnotified.ts`), lists every late row whether or not
 * the alert went (O5), and says when the alert cannot send or the check failed.
 */

export { UNNOTIFIED_ALERT_HOURS };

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
  /** A read-only view or a confirm page an operator can open (a GET), or null when there is none to link. */
  readonly href: string | null;
  /** The link's words; "open" when absent. */
  readonly hrefLabel?: string;
  /** What acts on this, shown as text: a CLI verb or the console place. */
  readonly cli: string;
}

export interface AttentionGroup {
  /** False when the backing store models nothing here in this backend (e.g. no stock library in files mode). */
  readonly modeled: boolean;
  readonly rows: readonly AttentionRow[];
  /** A failure or a gap the operator must see beside the rows (O5): a failed read, an alert that cannot send. */
  readonly problem?: string | null;
}

export interface NeedsAttentionView {
  readonly stockPending: AttentionGroup;
  readonly ownerPending: AttentionGroup;
  readonly qaFailed: AttentionGroup;
  /**
   * Pause and cancel notices still owed to a customer (L5, L6). Always set by
   * `collectDashboard`; optional only because the fixture in
   * scripts/screenshot-ops.tsx (outside this owner's paths) predates it, and
   * the component renders an absent group as not modeled.
   */
  readonly lifecycle?: AttentionGroup;
  /** site_rebuilt notices that failed after a swap (G2). Optional for the same reason. */
  readonly rebuiltNotices?: AttentionGroup;
  readonly unnotified: AttentionGroup;
  /** The sum of the groups' row counts, for the tile and heading. */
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
  /** The ops_audit ledger. Defaults to `lifecycleLedger()` (postgres: the ops_audit reader; files: none). */
  readonly ledger?: () => LifecycleLedger | null;
  /** The served version's ref, for G2's "still served" check. */
  readonly servedRef?: (slug: string) => Promise<string | null>;
  /** The 36-hour check's read. Defaults to the fenced cross-tenant read in postgres, the per-slug read otherwise. */
  readonly unnotified?: UnnotifiedReader;
  /** Where the alert's readiness is read (OPS_ALERT_TO, the sender, CRON_SECRET). */
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly alertSender?: (env: Readonly<Record<string, string | undefined>>) => unknown | null;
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

async function unnotifiedGroup(
  now: Date,
  read: UnnotifiedReader,
  readiness: { readonly recipient: boolean; readonly sender: boolean; readonly cronSecret: boolean },
): Promise<AttentionGroup> {
  const check = await loadUnnotifiedForOps(now, read);
  const gaps = [
    readiness.cronSecret ? null : "CRON_SECRET is not set, so the 6-hourly check does not run",
    readiness.recipient ? null : "OPS_ALERT_TO is not set",
    readiness.sender ? null : "no transactional sender is configured",
  ].filter((g): g is string => g !== null);
  const alertGap = gaps.length === 0 ? null : `The alert email cannot reach you: ${gaps.join("; ")}. Late rows reach you only here.`;
  if (!check.ok) {
    return {
      modeled: true,
      rows: [],
      problem: `The unnotified check failed (${check.error}), so late rows cannot be listed. Nothing here means none are late.${alertGap ? ` ${alertGap}` : ""}`,
    };
  }
  const rows: AttentionRow[] = check.rows.map((r) => ({
    slug: r.slug,
    primary: r.slug,
    secondary: `${r.actionClass} action ${r.id}, unnotified since ${r.performedAt}`,
    at: r.performedAt,
    href: `/ops/prospects/${r.slug}`,
    cli: "INV-2: the owner's notice email must go within 48 hours of the action; the 6-hourly alert lists it too (B3)",
  }));
  return { modeled: true, rows, problem: alertGap };
}

async function lifecycleGroup(ledger: LifecycleLedger | null): Promise<AttentionGroup> {
  const items = await lifecycleNeedsAttention(ledger);
  if (items === null) return { modeled: false, rows: [] };
  return {
    modeled: true,
    rows: items.map((item) => ({
      slug: item.slug,
      primary: item.slug,
      secondary: `${item.kind} notice owed (${item.notice})`,
      at: item.at,
      href: "/ops/subscriptions",
      cli: `repeat the same ${item.kind} from /ops/subscriptions; it sends the owed notice`,
    })),
  };
}

async function rebuiltGroup(ledger: LifecycleLedger | null, servedRef: (slug: string) => Promise<string | null>): Promise<AttentionGroup> {
  const owed = await rebuiltNoticesOwed(ledger);
  if (owed === null) return { modeled: false, rows: [] };
  const rows: AttentionRow[] = [];
  for (const o of owed) {
    let served: string | null | undefined;
    try {
      served = await servedRef(o.slug);
    } catch {
      served = undefined;
    }
    const since = o.rebuiltAt ? `version live since ${o.rebuiltAt.slice(0, 10)}` : "version not recorded";
    const resendable = o.ref !== null && served === o.ref;
    const state =
      served === undefined
        ? "the live version could not be read"
        : o.ref === null
          ? "recorded before refs were kept: tell the customer by hand"
          : served === o.ref
            ? "still live: can be sent again"
            : "no longer live: tell the customer by hand";
    rows.push({
      slug: o.slug,
      primary: o.slug,
      secondary: `site_rebuilt notice ${o.notice}, ${since}; ${state}`,
      at: o.at,
      href: resendable ? `/ops/generation/confirm?action=resend_notice&slug=${o.slug}` : `/ops/prospects/${o.slug}`,
      hrefLabel: resendable ? "re-send" : "open",
      cli: resendable ? "plain confirm; no regenerate, no spend" : "no console re-send: the notice would describe a site that is not live",
    });
  }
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
  // tenant read, for the activity feed (and for the 36-hour check off
  // postgres). A per-slug read error leaves that slug out of the feed rather
  // than blanking the page, and fails the 36-hour check, visibly.
  const actionsBySlug = new Map<string, SitePhotoActionRow[]>();
  const failedSlugs = new Set<string>();
  for (const p of prospects) {
    try {
      actionsBySlug.set(p.slug, await siteActionsFor(p.slug));
    } catch {
      actionsBySlug.set(p.slug, []);
      failedSlugs.add(p.slug);
    }
  }
  const allActions = [...actionsBySlug.values()].flat();

  const stockPending = stockLibrary.state === "ready" ? stockLibrary.counts.pending : null;
  const ownerPending = uploads.state === "ready" ? uploads.total : null;

  const stockPendingGroup = stockRows(stockLibrary);
  const ownerPendingGroup = ownerRows(uploads);
  const qaGroup = qaFailedRows(prospects);

  // The 36-hour check reads what the 6-hourly alert reads: the fenced
  // cross-tenant read in postgres; the per-slug rows gathered above otherwise
  // (a slug whose read failed fails the check, visibly, rather than dropping out).
  const read =
    deps.unnotified ??
    (backend === "postgres" && !deps.siteActionsFor
      ? postgresUnnotifiedReader()
      : perSlugUnnotifiedReader(
          async () => prospects.map((p) => p.slug),
          async (slug) => {
            if (failedSlugs.has(slug)) throw new Error("per-tenant action_log read failed");
            return actionsBySlug.get(slug) ?? [];
          },
        ));
  const env = deps.env ?? process.env;
  const unnotified = await unnotifiedGroup(now, read, unnotifiedAlertReadiness(env, deps.alertSender));

  const ledger = (deps.ledger ?? lifecycleLedger)();
  const lifecycle = await lifecycleGroup(ledger);
  const rebuiltNotices = await rebuiltGroup(ledger, deps.servedRef ?? (async (slug) => (await readServedSite(slug))?.ref ?? null));

  const groups = [stockPendingGroup, ownerPendingGroup, qaGroup, lifecycle, rebuiltNotices, unnotified];
  const needsAttention: NeedsAttentionView = {
    stockPending: stockPendingGroup,
    ownerPending: ownerPendingGroup,
    qaFailed: qaGroup,
    lifecycle,
    rebuiltNotices,
    unnotified,
    total: groups.reduce((sum, g) => sum + g.rows.length, 0),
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

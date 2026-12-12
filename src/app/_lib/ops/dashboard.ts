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
import { listOpenChangeRequests, type OpsChangeRequestRow } from "./change-requests";
import { etDay } from "./et-time";
import { takedownsOverdueGroup } from "./takedowns";
import type { TakedownRequestRow } from "@/lib/providers/db";
import { loadProspect, readServedSite, type ServedSite } from "@/app/_lib/sites/store";
import type { BusinessFacts } from "@/lib/schemas/site";
import { factsChangedGroup } from "./facts-changed";
import { ownerLedgerMissing, ownerLedgerUnfinished } from "@/app/_lib/photos/promote";
import { loadStockTakedownAttentionForOps } from "@/app/_lib/media/stock-takedown-wiring";
import { attestationStoreFor, openCorrections, type FactCorrectionRecord } from "@/app/_lib/sites/attestations";
import { redactLiveLinks } from "./outbox";
import { loadSiteStatuses, type SiteStatusDeps, type SiteStatusSummary } from "./site-status";
import { loadFactsKind, prospectStageOf } from "./prospect-status";
import { loadIntakeView } from "./intake";
import { pipelineOf, type PipelineView } from "./pipeline";
import type { CustomerStage, FactsGateKind } from "@/app/_lib/status/model";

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
 * posts. Nine groups: stock and owner photos pending review, generations in
 * qa_failed, lifecycle notices owed (slice 6d, L5 and L6; the L10 list),
 * site_rebuilt notices owed (compliance condition G2), owner-photo changes on
 * the live version with no `action_log` row (compliance condition CF2),
 * stock takedowns whose re-dress or customer notice has not succeeded (INV-29
 * P3, SR6, from the same ops_audit ledger), owner reports that a fact on
 * their site is wrong (L10-kk2; each holds that tenant's checkout until an
 * operator resolves it with the fact-corrections command), and the 36-hour
 * unnotified `action_log` rows (INV-2, B3). The last reads the
 * same loader as the 6-hourly alert (`./unnotified.ts`), lists every late row
 * whether or not the alert went (O5), and says when the alert cannot send or
 * the check failed.
 *
 * CF2 (docs/03 INV-14, "the regenerate carry-forward", sprint gg): a photo
 * promote or a regenerate that swapped in a version putting an owner photo up
 * or taking one down, and whose ledger write then failed, leaves a served
 * version whose `ownerChange` no `action_log` row names
 * (`ownerLedgerUnfinished`). The B3 alert cannot see a row that does not
 * exist, so this group is where it surfaces, for as long as that version is
 * live. A tenant whose served version or action_log could not be read is
 * named in the group's problem, never read as finished.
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
  /** How long the thing has waited, as words ("open 6 hours"), where the wait itself matters (an owner fact report holds checkout). */
  readonly openFor?: string;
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
  /** Pause and cancel notices still owed to a customer (L5, L6). Not modeled without the ops_audit ledger. */
  readonly lifecycle: AttentionGroup;
  /** site_rebuilt notices that failed after a swap (G2). Not modeled without the ops_audit ledger. */
  readonly rebuiltNotices: AttentionGroup;
  /** Owner-photo changes on the live version that no action_log row names (CF2, INV-1). */
  readonly ownerLedger: AttentionGroup;
  /** Withdrawn stock photos whose re-dress or customer notice has not succeeded (INV-29 P3, SR6). Not modeled without the ops_audit ledger. */
  readonly stockTakedown: AttentionGroup;
  /**
   * Owner reports that a fact on their site is wrong, still open (L10-kk2).
   * Each holds that tenant's checkout. Always set by `collectDashboard`;
   * optional only so a hand-built view (scripts/screenshot-ops.tsx) still
   * compiles without it.
   */
  readonly factCorrections?: AttentionGroup;
  /**
   * Issue #54: tenants whose confirmed facts have no phone a customer could
   * call. Claim, checkout and publish refuse each one. Optional only so a
   * hand-built view still compiles without it.
   */
  readonly noPhone?: AttentionGroup;
  /**
   * Issue #239: tenants whose facts changed after their live version was
   * built (an owner saved their street, say), so a rebuild is owed. Always set
   * by `collectDashboard`; optional for hand-built views.
   */
  readonly factsChanged?: AttentionGroup;
  readonly unnotified: AttentionGroup;
  /**
   * Open owner change requests one business day or less from due, or past it
   * (issue #63). Always set by `collectDashboard`; optional for hand-built views.
   */
  readonly changeRequestsDue?: AttentionGroup;
  /**
   * Issue #41: open take-down requests past the 1 business day the prospect
   * notice promises. Always set by `collectDashboard`; optional for hand-built views.
   */
  readonly takedownsOverdue?: AttentionGroup;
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
  /**
   * Live, offline and preview counts and the domain count (issue #97). Always
   * set by `collectDashboard`; optional only so a hand-built view still compiles.
   */
  readonly siteStatus?: SiteStatusSummary;
  /**
   * Issue #169: Home's pipeline, the stage of every prospect counted with the
   * site summary and the start requests. Always set by `collectDashboard`;
   * optional for hand-built views.
   */
  readonly pipeline?: PipelineView;
  /** Slug to business name, for Home's action rows. Always set by `collectDashboard`; optional for hand-built views. */
  readonly businessNames?: ReadonlyMap<string, string>;
  /**
   * Issue #171: slug to customer stage (null where it could not be read), the
   * same stages the pipeline counts, so the Work queue can list the businesses
   * awaiting their owner's review. Always set by `collectDashboard`; optional
   * for hand-built views.
   */
  readonly stagesBySlug?: ReadonlyMap<string, CustomerStage | null>;
}

export interface DashboardDeps {
  readonly backend?: DataBackend;
  /** The publish, plan and domain reads behind the site status tiles. Defaults to the stores. */
  readonly siteStatus?: SiteStatusDeps;
  /** Cross-slug action_log read, composed from the per-slug tenant read. */
  readonly siteActionsFor?: (slug: string) => Promise<SitePhotoActionRow[]>;
  readonly stockLibrary?: () => Promise<StockLibraryView>;
  readonly uploads?: () => Promise<PendingUploadsView>;
  readonly outbound?: OutboundStatsDeps;
  readonly now?: () => Date;
  /** The ops_audit ledger. Defaults to `lifecycleLedger()` (postgres: the ops_audit reader; files: none). */
  readonly ledger?: () => LifecycleLedger | null;
  /** The served version's ref, for G2's "still served" check. Defaults to the served read below. */
  readonly servedRef?: (slug: string) => Promise<string | null>;
  /** The served version (its ref, generation and stored inputs), for CF2. Defaults to `readServedSite` over `roots`. */
  readonly servedSite?: (slug: string) => Promise<Pick<ServedSite, "ref" | "generation" | "inputs"> | null>;
  /** The 36-hour check's read. Defaults to the fenced cross-tenant read in postgres, the per-slug read otherwise. */
  readonly unnotified?: UnnotifiedReader;
  /** Where the alert's readiness is read (OPS_ALERT_TO, the sender, CRON_SECRET). */
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly alertSender?: (env: Readonly<Record<string, string | undefined>>) => unknown | null;
  /**
   * One tenant's owner fact reports (L10-kk2), or null when this backend has
   * no store for them (postgres before the provider tables land). Defaults to
   * the attestation store's per-tenant read.
   */
  readonly factCorrectionsFor?: ((slug: string) => Promise<readonly FactCorrectionRecord[]>) | null;
  /** Open change requests with due dates (issue #63). Defaults to the /ops queue's read. */
  readonly changeRequestsOpen?: (now: Date) => Promise<readonly OpsChangeRequestRow[]>;
  /** Every take-down request (issue #41). Defaults to the /ops/takedowns read. */
  readonly takedowns?: () => Promise<readonly TakedownRequestRow[]>;
  /** The confirm step's gate kind for a claimed slug (issue #169, the stage). Defaults to the step's read. */
  readonly factsKindFor?: (slug: string) => Promise<FactsGateKind | null>;
  /** Start requests held, or null when unreadable (issue #169). Defaults to the /ops/requests read. */
  readonly intakeCount?: () => Promise<number | null>;
  /** The facts on record, for issue #239's facts-changed check. Defaults to `loadProspect` over `roots`. */
  readonly factsFor?: (slug: string) => Promise<BusinessFacts | null>;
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
          href: "/ops/media",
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
    rows: items.map((item) =>
      // Issue #251: a pause made at Stripe took the site down and told the owner nothing.
      item.notice === "owed_stripe_pause"
        ? {
            slug: item.slug,
            primary: item.slug,
            secondary: "pause notice owed: paused at Stripe, the owner was not told",
            at: item.at,
            href: "/ops/businesses/subscriptions",
            cli: "pause it from /ops/subscriptions with the reason and the same resume choice as at Stripe; it sends the approved notice. Pause only from the ops console.",
          }
        : {
            slug: item.slug,
            primary: item.slug,
            secondary: `${item.kind} notice owed (${item.notice})`,
            at: item.at,
            href: "/ops/businesses/subscriptions",
            cli: `repeat the same ${item.kind} from /ops/subscriptions; it sends the owed notice`,
          },
    ),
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

/**
 * L10-kk2: every open owner report that a fact is wrong, one row each, read
 * per tenant over the listed prospects (no new cross-tenant read). The row
 * carries what the operator needs to act: the facts named and the owner's
 * note, with any credential-bearing link cut to its origin (INV-14 B2). The
 * note is the owner's words for the operator, shown here and in the CLI, and
 * nowhere a page is built from. What acts on it is the fact-corrections
 * command, never a control here (INV-28 clause 5).
 */
/**
 * How long an owner report has been open, in words: hours under two days,
 * then whole days. A time that does not parse reads as unknown, never as
 * fresh, so a corrupt row cannot look like it just arrived.
 */
export function openForLabel(reportedAt: string, now: Date): string {
  const at = Date.parse(reportedAt);
  if (!Number.isFinite(at)) return "open for an unknown time";
  const hours = Math.floor((now.getTime() - at) / 3_600_000);
  if (hours < 1) return "open under an hour";
  if (hours < 48) return `open ${hours} hour${hours === 1 ? "" : "s"}`;
  return `open ${Math.floor(hours / 24)} days`;
}

/**
 * Issue #54: every readable record with no phone a customer could call. A
 * surface, not an actuator: it says what refuses and what clears it.
 */
export function noPhoneGroup(prospects: readonly ProspectRow[]): AttentionGroup {
  const rows: AttentionRow[] = prospects
    .filter((p) => p.record === "record" && p.phoneOnFile === false)
    .map((p) => ({
      slug: p.slug,
      primary: p.businessName ? `${p.businessName}, ${p.slug}` : p.slug,
      secondary: `No phone a customer could call in the confirmed facts (plan: ${p.subscriptionState}). Claim, checkout and publish refuse this tenant until one is added.`,
      at: null,
      href: `/ops/prospects/${p.slug}`,
      cli: "add the owner's business phone to the facts, have it confirmed (ADR-0003), then regenerate",
    }));
  return { modeled: true, rows };
}

async function factCorrectionsGroup(
  prospects: readonly ProspectRow[],
  read: ((slug: string) => Promise<readonly FactCorrectionRecord[]>) | null,
  now: Date,
): Promise<AttentionGroup> {
  if (!read) return { modeled: false, rows: [] };
  const rows: AttentionRow[] = [];
  const unread: string[] = [];
  for (const p of prospects) {
    let open: FactCorrectionRecord[];
    try {
      open = openCorrections(await read(p.slug));
    } catch {
      unread.push(p.slug);
      continue;
    }
    for (const c of open) {
      const named = c.fields.length > 0 ? `wrong: ${c.fields.join(", ")}` : "no fact named";
      const note = c.note ? `; note: "${redactLiveLinks(c.note.replace(/\n/g, " / "))}"` : "";
      rows.push({
        slug: p.slug,
        // The slug itself, which the resolve command takes, beside the name.
        primary: p.businessName ? `${p.businessName}, ${p.slug}` : p.slug,
        secondary: `Owner report ${c.id}, ${named}${note}. Checkout is held for this tenant.`,
        at: c.reportedAt,
        openFor: openForLabel(c.reportedAt, now),
        href: `/ops/prospects/${p.slug}`,
        cli: `correct the record and regenerate if a fact is wrong, then: npm run facts:corrections -- resolve ${p.slug} ${c.id} --outcome facts_updated|no_change_needed --operator "First Last"`,
      });
    }
  }
  rows.sort((a, b) => (a.at ?? "").localeCompare(b.at ?? ""));
  const problem =
    unread.length === 0
      ? null
      : `The fact reports of ${unread.length} tenant${unread.length === 1 ? "" : "s"} could not be read (${unread.join(", ")}), so an open report there cannot be ruled out. Nothing listed does not mean none.`;
  return { modeled: true, rows, problem };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * CF2: each tenant whose live version put an owner photo up or took one down
 * and has a photo of that change on no action_log row naming that version
 * (per photo id, `ownerLedgerUnfinished`, the function the promote's finish
 * and the regenerate's backstop use). Only tenants with a ready
 * site are read. The row says what the version changed, where to look, and
 * what finishes it: re-running the photos promote for the slug, whose
 * first step writes the missing rows from the version's `ownerChange` (only
 * the missing ids, at the version's finishedAt) and whose last sends the
 * photo email (`src/app/_lib/photos/promote.ts`). The
 * command names the photos the version changed: `--withdraw` for a takedown
 * (already withdrawn, so only the stored copies are removed again) or
 * `--approve` for a photo put up (already approved, so nothing is re-recorded).
 */
async function ownerLedgerGroup(
  slugs: readonly string[],
  actionsBySlug: ReadonlyMap<string, readonly SitePhotoActionRow[]>,
  failedSlugs: ReadonlySet<string>,
  served: (slug: string) => Promise<Pick<ServedSite, "ref" | "generation" | "inputs"> | null>,
): Promise<AttentionGroup> {
  const rows: AttentionRow[] = [];
  const unread: string[] = [];
  for (const slug of slugs) {
    let site: Pick<ServedSite, "ref" | "generation" | "inputs"> | null;
    try {
      site = await served(slug);
    } catch {
      unread.push(slug);
      continue;
    }
    const change = site?.inputs?.ownerChange;
    if (!site || !change || (change.added.length === 0 && change.removed.length === 0)) continue;
    if (failedSlugs.has(slug)) {
      unread.push(slug);
      continue;
    }
    const actions = actionsBySlug.get(slug) ?? [];
    if (!ownerLedgerUnfinished(site.ref, change, actions)) continue;
    const missing = ownerLedgerMissing(site.ref, change, actions);
    const unlogged = [...missing.added, ...missing.removed];
    const total = change.added.length + change.removed.length;
    const what = [
      change.added.length > 0 ? `put ${plural(change.added.length, "owner photo")} up` : null,
      change.removed.length > 0 ? `took ${plural(change.removed.length, "owner photo")} down` : null,
    ]
      .filter((w): w is string => w !== null)
      .join(" and ");
    const verb = change.removed.length > 0 ? `--withdraw ${change.removed.join(" ")}` : `--approve ${change.added.join(" ")}`;
    rows.push({
      slug,
      primary: slug,
      secondary:
        unlogged.length === total
          ? `The live version (${site.ref}) ${what}; no action_log row names it (INV-1), so the owner has not been emailed.`
          : `The live version (${site.ref}) ${what}; no action_log row names ${unlogged.length} of those ${plural(total, "photo")} (${unlogged.join(", ")}), so the ledger is unfinished (INV-1).`,
      at: site.generation.finishedAt || null,
      href: `/ops/prospects/${slug}`,
      cli: `re-run the photos promote: npm run photo-link -- ${slug} ${verb} --operator "First Last"; it writes the missing rows, then the photo email`,
    });
  }
  const problem =
    unread.length === 0
      ? null
      : `The live version or the action_log of ${plural(unread.length, "tenant")} could not be read (${unread.join(", ")}), so an unlogged owner-photo change there cannot be ruled out. Nothing listed does not mean none.`;
  return { modeled: true, rows, problem };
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

/**
 * Issue #63: an open change request one business day from due, or late, is an
 * ops alert. A failed read says so rather than showing an empty queue.
 */
export async function changeRequestsDueGroup(
  now: Date,
  read: (now: Date) => Promise<readonly OpsChangeRequestRow[]>,
): Promise<AttentionGroup> {
  let open: readonly OpsChangeRequestRow[];
  try {
    open = await read(now);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { modeled: true, rows: [], problem: `The change request read failed (${reason}), so due requests cannot be listed.` };
  }
  return {
    modeled: true,
    rows: open
      .filter((row) => row.urgency !== "on_track")
      .map((row) => ({
        slug: row.request.slug,
        primary: row.request.slug,
        secondary: `${row.urgency === "late" ? "Late" : "Due within 1 business day"}: ${row.request.summary} (${row.tier}, due ${etDay(Date.parse(row.dueAt))})`,
        at: row.dueAt,
        href: "/ops/work",
        cli: "make the change, then Mark done in /ops/change-requests",
      })),
  };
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

  // One served read per slug, shared by G2's "still served" check and CF2.
  const servedCache = new Map<string, Promise<Pick<ServedSite, "ref" | "generation" | "inputs"> | null>>();
  const readServed =
    deps.servedSite ?? ((slug: string) => readServedSite(slug, { prospectsRoot: roots.prospectsRoot, sitesRoot: roots.sitesRoot }));
  const servedSite = (slug: string) => {
    let hit = servedCache.get(slug);
    if (!hit) {
      hit = readServed(slug);
      servedCache.set(slug, hit);
    }
    return hit;
  };

  const ledger = (deps.ledger ?? lifecycleLedger)();
  const lifecycle = await lifecycleGroup(ledger);
  const rebuiltNotices = await rebuiltGroup(ledger, deps.servedRef ?? (async (slug) => (await servedSite(slug))?.ref ?? null));
  const ownerLedger = await ownerLedgerGroup(
    prospects.filter((p) => p.generation === "ready").map((p) => p.slug),
    actionsBySlug,
    failedSlugs,
    servedSite,
  );

  // SR6: the same ops_audit reader, the takedown's own rows.
  const stockTakedown: AttentionGroup = await loadStockTakedownAttentionForOps(ledger ? (input) => ledger.list(input) : null);

  const correctionsRead =
    deps.factCorrectionsFor !== undefined
      ? deps.factCorrectionsFor
      : (() => {
          try {
            const store = attestationStoreFor(backend);
            return store ? (slug: string) => store.corrections.listBySlug(slug) : null;
          } catch (err) {
            // The store could not be opened at all: every tenant reads as
            // unread, so the group says so rather than showing nothing.
            return async () => {
              throw err;
            };
          }
        })();
  const factCorrections = await factCorrectionsGroup(prospects, correctionsRead, now);

  const noPhone = noPhoneGroup(prospects);

  const factsChanged = await factsChangedGroup(
    prospects.filter((p) => p.generation === "ready").map((p) => ({ slug: p.slug, businessName: p.businessName })),
    servedSite,
    deps.factsFor ?? (async (slug) => (await loadProspect(slug, { prospectsRoot: roots.prospectsRoot, sitesRoot: roots.sitesRoot }))?.facts ?? null),
  );

  const changeRequestsDue = await changeRequestsDueGroup(now, deps.changeRequestsOpen ?? ((at) => listOpenChangeRequests({ now: at })));

  const takedownsOverdue = await takedownsOverdueGroup(now, deps.takedowns);

  const groups = [
    stockPendingGroup,
    ownerPendingGroup,
    qaGroup,
    lifecycle,
    rebuiltNotices,
    ownerLedger,
    stockTakedown,
    factCorrections,
    noPhone,
    factsChanged,
    changeRequestsDue,
    takedownsOverdue,
    unnotified,
  ];
  const needsAttention: NeedsAttentionView = {
    stockPending: stockPendingGroup,
    ownerPending: ownerPendingGroup,
    qaFailed: qaGroup,
    lifecycle,
    rebuiltNotices,
    ownerLedger,
    stockTakedown,
    factCorrections,
    noPhone,
    factsChanged,
    changeRequestsDue,
    takedownsOverdue,
    unnotified,
    total: groups.reduce((sum, g) => sum + g.rows.length, 0),
  };

  const siteRead = await loadSiteStatuses(prospects.map((p) => p.slug), roots, deps.siteStatus ?? {});
  const siteStatus = siteRead.summary;

  // Issue #169: the stage of every prospect, exactly as the Businesses list
  // derives it (the confirm step's gate read for claimed rows only), and the
  // start requests, for Home's pipeline.
  const factsKindFor = deps.factsKindFor ?? loadFactsKind;
  const stages = await Promise.all(
    prospects.map(async (p) => {
      const site = siteRead.bySlug.get(p.slug) ?? null;
      const facts = p.subscriptionState === "claimed" ? await factsKindFor(p.slug) : null;
      return prospectStageOf(p, site, facts);
    }),
  );
  const intakeCount = deps.intakeCount ?? (async () => (await loadIntakeView()).rows.length);
  let newRequests: number | null;
  try {
    newRequests = await intakeCount();
  } catch {
    newRequests = null;
  }
  const pipeline = pipelineOf(stages, siteStatus, newRequests);
  const businessNames = new Map(prospects.filter((p) => p.businessName).map((p) => [p.slug, p.businessName as string]));
  const stagesBySlug = new Map(prospects.map((p, i) => [p.slug, stages[i] ?? null]));

  return {
    backend,
    overview,
    siteStatus,
    pipeline,
    businessNames,
    stagesBySlug,
    activeSubscriptions: overview.subscriptionsByState.active,
    revenue: revenueFrom(subscriptions),
    outbound,
    stockPending,
    ownerPending,
    needsAttention,
    activity: activityFrom(prospects, outbox, allActions),
  };
}

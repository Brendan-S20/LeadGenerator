import { loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { publishStore, type PublishState, type PublishStore } from "@/app/_lib/publish/store";
import {
  billingOf,
  siteStandingOf,
  SITE_VISIBILITIES,
  type Billing,
  type SiteStanding,
  type SiteVisibility,
} from "@/app/_lib/status/model";
import type { PublishEventRow, TenantDomainRow, TenantStatus } from "@/lib/providers/db/types";
import { listTenantDomains } from "./domains";
import { defaultOpsRoots, type OpsRoots } from "./roots";

/**
 * Where every site stands, for the /ops list and the KPI tiles (issue #97).
 * Read only: the publish record (`publish/store.ts`), the subscription record
 * and the one cross-tenant domain read. No provider call: a pause is taken
 * from the tenant status `unpublishTenant` writes, not from Stripe, so a pause
 * the provider holds and the record has not caught up with does not show here.
 *
 * The words come from the status model (issue #168, `status/model.ts`): the
 * site dimension splits what used to be one "live" bucket into an outreach
 * site (public, unpaid, with the unreviewed notice) and a customer-approved
 * live site (a paid plan serves it), and the plan column is the billing
 * dimension, with its own Test marker. This module only reads the stores and
 * hands the stored states to the model.
 */

export type PublishBucket = SiteVisibility | "unread";

export interface PublishStatus extends SiteStanding {
  readonly bucket: PublishBucket;
  /** The stored `tenants.status` the bucket was read from, for the stage mapping. Null when unread. */
  readonly tenantStatus: TenantStatus | null;
  /** The last unpublish row's result, for the stage mapping. */
  readonly lastUnpublishResult: string | null;
}

export type PlanLabel = Billing["status"] | "unread";

export interface PlanStatus extends Omit<Billing, "status"> {
  readonly status: PlanLabel;
}

export type DomainStatus =
  | { readonly kind: "not_modeled" }
  | { readonly kind: "unread" }
  | { readonly kind: "none" }
  | { readonly kind: "set"; readonly domain: string; readonly status: string; readonly ssl: string | null };

export interface SiteStatus {
  readonly publish: PublishStatus;
  readonly plan: PlanStatus;
  readonly domain: DomainStatus;
}

export interface SiteStatusSummary {
  /** Public, unpaid, with the unreviewed notice. */
  readonly outreach: number;
  /** A paid plan serves it. */
  readonly customerLive: number;
  readonly offline: number;
  readonly privateDraft: number;
  readonly unread: number;
  /** Null when domains are not modeled in this backend (files mode). */
  readonly domains: { readonly total: number; readonly verified: number } | null;
  /** True when the domain read failed; `domains` is then null too. */
  readonly domainsUnread: boolean;
}

export const PUBLISH_BUCKETS: readonly PublishBucket[] = [...SITE_VISIBILITIES, "unread"];

/** The site dimension from the stored records. Pure. */
export function publishStatusOf(
  state: PublishState,
  plan: Pick<SubscriptionRecord, "state" | "live">,
  lastUnpublish: Pick<PublishEventRow, "result"> | null,
  lastPublish: Pick<PublishEventRow, "result"> | null = null,
): PublishStatus {
  const lastUnpublishResult = lastUnpublish?.result ?? null;
  const standing = siteStandingOf({
    tenantStatus: state.status,
    publishedAt: state.publishedAt,
    lastPublishResult: lastPublish?.result ?? null,
    lastUnpublishResult,
    subscriptionState: plan.state,
    subscriptionLive: plan.live,
  });
  return { ...standing, bucket: standing.visibility, tenantStatus: state.status, lastUnpublishResult };
}

/** The billing dimension for the plan column. A `paused` tenant status on an active plan reads as collection paused. Pure. */
export function planStatusOf(
  sub: Pick<SubscriptionRecord, "state" | "live">,
  tenantStatus: PublishState["status"] | null,
  lastUnpublish: Pick<PublishEventRow, "result"> | null = null,
): PlanStatus {
  return billingOf({
    subscriptionState: sub.state,
    subscriptionLive: sub.live,
    tenantStatus,
    lastUnpublishResult: lastUnpublish?.result ?? null,
  });
}

export function domainStatusOf(rows: readonly TenantDomainRow[] | null | "unread", slug: string): DomainStatus {
  if (rows === "unread") return { kind: "unread" };
  if (rows === null) return { kind: "not_modeled" };
  const row = rows.find((r) => r.slug === slug);
  return row ? { kind: "set", domain: row.domain, status: row.status, ssl: row.ssl } : { kind: "none" };
}

export function summarizeSiteStatuses(
  statuses: Iterable<SiteStatus>,
  domains: readonly TenantDomainRow[] | null | "unread",
): SiteStatusSummary {
  const counts = { outreach: 0, customerLive: 0, offline: 0, privateDraft: 0, unread: 0 };
  const key: Record<PublishBucket, keyof typeof counts> = {
    outreach: "outreach",
    customer_live: "customerLive",
    offline: "offline",
    private_draft: "privateDraft",
    unread: "unread",
  };
  for (const s of statuses) counts[key[s.publish.bucket]] += 1;
  return {
    ...counts,
    domains:
      domains === null || domains === "unread"
        ? null
        : { total: domains.length, verified: domains.filter((d) => d.status === "verified").length },
    domainsUnread: domains === "unread",
  };
}

export interface SiteStatusDeps {
  readonly publish?: PublishStore;
  readonly subscription?: (slug: string) => Promise<Pick<SubscriptionRecord, "state" | "live">>;
  readonly domains?: () => Promise<TenantDomainRow[] | null>;
}

export interface SiteStatusRead {
  readonly bySlug: ReadonlyMap<string, SiteStatus>;
  readonly summary: SiteStatusSummary;
}

/**
 * One status per slug. A slug whose publish or plan read fails reads
 * `unread`, never a private draft: a row that hides a failure as "not public"
 * would let a public site go unnoticed. (Its `visibility` field is filled only
 * so the type holds; read `bucket`.)
 */
export async function loadSiteStatuses(
  slugs: readonly string[],
  roots: OpsRoots = defaultOpsRoots(),
  deps: SiteStatusDeps = {},
): Promise<SiteStatusRead> {
  const store = deps.publish ?? publishStore();
  const subscription =
    deps.subscription ?? ((slug: string) => loadSubscription(slug, { subscriptionsRoot: roots.subscriptionsRoot }));

  let domains: TenantDomainRow[] | null | "unread";
  try {
    domains = await (deps.domains ?? listTenantDomains)();
  } catch {
    domains = "unread";
  }

  const bySlug = new Map<string, SiteStatus>();
  for (const slug of slugs) {
    const domain = domainStatusOf(domains, slug);
    try {
      const [state, sub] = await Promise.all([store.state(slug), subscription(slug)]);
      const offline = state.status === "offboarding" || state.status === "paused";
      const lastUnpublish = offline ? await store.latestEvent(slug, "unpublish") : null;
      const lastPublish = state.status === "live" ? await store.latestEvent(slug, "publish") : null;
      bySlug.set(slug, {
        publish: publishStatusOf(state, sub, lastUnpublish, lastPublish),
        plan: planStatusOf(sub, state.status, lastUnpublish),
        domain,
      });
    } catch {
      bySlug.set(slug, {
        publish: { bucket: "unread", visibility: "private_draft", cause: "read failed", publishedAt: null, tenantStatus: null, lastUnpublishResult: null },
        plan: { status: "unread", test: false, mode: null, paused: false },
        domain,
      });
    }
  }
  return { bySlug, summary: summarizeSiteStatuses(bySlug.values(), domains) };
}

/** The `?status=` filter value, or null for every row. */
export function publishFilterOf(raw: string | string[] | undefined): PublishBucket | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return PUBLISH_BUCKETS.find((b) => b === value) ?? null;
}

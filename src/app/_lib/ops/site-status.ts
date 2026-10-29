import { loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { servesPlanState } from "@/app/_lib/publish/publish";
import { OUTREACH_RESULT } from "@/app/_lib/publish/outreach";
import { publishStore, type PublishState, type PublishStore } from "@/app/_lib/publish/store";
import type { PublishEventRow, TenantDomainRow } from "@/lib/providers/db/types";
import { listTenantDomains } from "./domains";
import { defaultOpsRoots, type OpsRoots } from "./roots";

/**
 * Where every site stands, for the /ops list and the KPI tiles (issue #97).
 * Read only: the publish record (`publish/store.ts`), the subscription record
 * and the one cross-tenant domain read. No provider call: a pause is taken
 * from the tenant status `unpublishTenant` writes, not from Stripe, so a pause
 * the provider holds and the record has not caught up with does not show here.
 *
 * "live" means the stored record says the public host serves the site: status
 * `live`, `published_at` set, and a plan state the serving functions accept
 * (`servesPlanState`, migration 0035) with a known mode (`live` not null), or
 * an outreach publish nobody has bought yet (0039's outreach branch). A `live` status whose plan no longer
 * serves reads offline, with the plan as the cause, because that is what a
 * visitor gets.
 */

export type PublishBucket = "preview" | "live" | "offline" | "unread";

export interface PublishStatus {
  readonly bucket: PublishBucket;
  /** Why it is offline, or the half-done state. Null for preview and live. */
  readonly cause: string | null;
  readonly publishedAt: string | null;
}

export type PlanLabel = "none" | "claimed" | "active" | "past due" | "paused" | "canceled" | "unread";

export interface PlanStatus {
  readonly label: PlanLabel;
  /** TEST or live money, from the record's own `live`. Null when not known or no plan. */
  readonly mode: "TEST" | "live" | null;
}

export type DomainStatus =
  | { readonly kind: "not_modeled" }
  | { readonly kind: "unread" }
  | { readonly kind: "none" }
  | { readonly kind: "set"; readonly domain: string; readonly status: string };

export interface SiteStatus {
  readonly publish: PublishStatus;
  readonly plan: PlanStatus;
  readonly domain: DomainStatus;
}

export interface SiteStatusSummary {
  readonly live: number;
  readonly offline: number;
  readonly preview: number;
  readonly unread: number;
  /** Null when domains are not modeled in this backend (files mode). */
  readonly domains: { readonly total: number; readonly verified: number } | null;
  /** True when the domain read failed; `domains` is then null too. */
  readonly domainsUnread: boolean;
}

export const PUBLISH_BUCKETS: readonly PublishBucket[] = ["live", "offline", "preview", "unread"];

const OFFLINE_CAUSE: Readonly<Record<string, string>> = {
  paused: "paused",
  canceled: "plan canceled",
  offboarding: "offboarding",
  operator_hold: "operator hold",
  owner_takedown_request: "take-down request",
};

/** The publish bucket and cause from the stored records. Pure. */
export function publishStatusOf(
  state: PublishState,
  plan: Pick<SubscriptionRecord, "state" | "live">,
  lastUnpublish: Pick<PublishEventRow, "result"> | null,
  lastPublish: Pick<PublishEventRow, "result"> | null = null,
): PublishStatus {
  const publishedAt = state.publishedAt;
  const planState = plan.state;
  switch (state.status) {
    case "preview":
      return { bucket: "preview", cause: null, publishedAt };
    case "live":
      if (!publishedAt) return { bucket: "offline", cause: "no publish date", publishedAt };
      if ((planState === "none" || planState === "claimed") && lastPublish?.result === OUTREACH_RESULT) {
        return { bucket: "live", cause: "outreach, not bought", publishedAt };
      }
      if (!servesPlanState(planState)) return { bucket: "offline", cause: `not served: plan ${planState.replace("_", " ")}`, publishedAt };
      // 0035 and 0039 serve a paid plan only with a known mode (`s.live is not null`).
      if (plan.live === null) return { bucket: "offline", cause: "not served: plan mode unknown", publishedAt };
      return { bucket: "live", cause: null, publishedAt };
    case "publishing":
      return { bucket: "offline", cause: "publish did not finish", publishedAt };
    case "paused":
      return { bucket: "offline", cause: (lastUnpublish && OFFLINE_CAUSE[lastUnpublish.result]) ?? "paused", publishedAt };
    case "offboarding":
      return { bucket: "offline", cause: (lastUnpublish && OFFLINE_CAUSE[lastUnpublish.result]) ?? "offboarding", publishedAt };
    case "closed":
      return { bucket: "offline", cause: "closed", publishedAt };
  }
}

/** The plan column. A `paused` tenant status wins over an active record. Pure. */
export function planStatusOf(
  sub: Pick<SubscriptionRecord, "state" | "live">,
  tenantStatus: PublishState["status"] | null,
  lastUnpublish: Pick<PublishEventRow, "result"> | null = null,
): PlanStatus {
  const mode = sub.state === "none" || sub.live === null ? null : sub.live ? "live" : "TEST";
  // An operator hold or a take-down request also sets `paused`; that is the site, not the plan.
  const planPaused = lastUnpublish === null || lastUnpublish.result === "paused";
  if (tenantStatus === "paused" && sub.state === "active" && planPaused) return { label: "paused", mode };
  const label: PlanLabel = sub.state === "past_due" ? "past due" : sub.state;
  return { label, mode };
}

export function domainStatusOf(rows: readonly TenantDomainRow[] | null | "unread", slug: string): DomainStatus {
  if (rows === "unread") return { kind: "unread" };
  if (rows === null) return { kind: "not_modeled" };
  const row = rows.find((r) => r.slug === slug);
  return row ? { kind: "set", domain: row.domain, status: row.status } : { kind: "none" };
}

export function summarizeSiteStatuses(
  statuses: Iterable<SiteStatus>,
  domains: readonly TenantDomainRow[] | null | "unread",
): SiteStatusSummary {
  const counts = { live: 0, offline: 0, preview: 0, unread: 0 };
  for (const s of statuses) counts[s.publish.bucket] += 1;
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
 * `unread`, never preview: a row that hides a failure as "not live" would let
 * a live site go unnoticed.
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
      bySlug.set(slug, { publish: { bucket: "unread", cause: "read failed", publishedAt: null }, plan: { label: "unread", mode: null }, domain });
    }
  }
  return { bySlug, summary: summarizeSiteStatuses(bySlug.values(), domains) };
}

/** The `?status=` filter value, or null for every row. */
export function publishFilterOf(raw: string | string[] | undefined): PublishBucket | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return PUBLISH_BUCKETS.find((b) => b === value) ?? null;
}

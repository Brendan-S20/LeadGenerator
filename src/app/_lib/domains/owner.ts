import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { servesPlanState } from "@/app/_lib/publish/publish";
import { PREVIEW_STATE, publishStore, type PublishState } from "@/app/_lib/publish/store";
import { purgeTenantCache } from "@/app/_lib/tenant-cache";
import { ownerDomainInput } from "@/lib/domains/host";
import { forgetCustomDomain, resolveCustomDomain } from "@/lib/domains/resolve";
import { DbError, type TenantDomainRow, type TenantDomainsTable } from "@/lib/providers/db";
import { DomainProviderError, selectDomainProvider, type DomainProvider } from "@/lib/providers/domains";
import type { OwnerDomainView } from "./display";

export { domainDisplay, liveDomainOf, type DomainDisplay, type OwnerDomainView } from "./display";

/**
 * The owner's own domain on /account (ADR-0030, ADR-0035). Every function
 * takes the session's slug; nothing here reads a slug from the form.
 */

export const ATTACH_LIMIT_PER_HOUR = 5;
export const CHECK_LIMIT_PER_HOUR = 30;
const HOUR_MS = 3_600_000;

export interface DomainDeps {
  readonly table?: TenantDomainsTable | null;
  readonly provider?: DomainProvider;
  readonly now?: () => Date;
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** The tenant's publish state (ADR-0034). Defaults to the publish store. */
  readonly publishState?: (slug: string) => Promise<PublishState>;
  /** The edge resolver, asked whether the domain serves this tenant now. Defaults to `resolveCustomDomain`. */
  readonly resolve?: (domain: string) => Promise<string | null>;
  /**
   * Deletes the tenant's edge-cached pages (issue #283). Defaults to
   * `purgeTenantCache`, which never throws. A cache hit never reaches the site
   * route's per-request domain check, so every write that can change which
   * host serves the tenant (attach, a check that writes state, removal) drops
   * the copies: a removed or unverified domain stops answering, and a
   * subdomain page cached before the domain verified gives way to the 301.
   */
  readonly purge?: (slug: string) => Promise<unknown>;
}

async function purgeOf(slug: string, deps: DomainDeps): Promise<void> {
  await (deps.purge ?? purgeTenantCache)(slug);
}

function tableOf(deps: DomainDeps): TenantDomainsTable | null {
  if (deps.table !== undefined) return deps.table;
  return selectDataBackend() === "postgres" ? storeDb().tenantDomains : null;
}

/** The tenant's domain row, or "unsupported" without the postgres backend. No gate: /ops reads it for the operator. */
export async function readTenantDomain(slug: string, deps: DomainDeps = {}): Promise<TenantDomainRow | null | "unsupported"> {
  const table = tableOf(deps);
  if (table === null) return "unsupported";
  return table.getForTenant(slug);
}

/** An unreadable publish state reads as not published: the gate fails closed. */
async function publishStateOf(slug: string, deps: DomainDeps): Promise<PublishState> {
  try {
    return await (deps.publishState ?? ((s: string) => publishStore().state(s)))(slug);
  } catch {
    return PREVIEW_STATE;
  }
}

type DomainSub = Pick<SubscriptionRecord, "state" | "live">;

/**
 * Why the form is closed. `not_live`: the site is not published and live on
 * an active plan (ADR-0034's own test, `isLiveForOwner`). `plan`: the site is
 * live but the plan is not in live mode, so `resolve_custom_domain` would
 * never serve the domain; the card calls it Coming soon, never "once your
 * site is live".
 */
export type DomainGate = { ok: true } | { ok: false; reason: "not_live" | "plan" };

/** The same conditions `resolve_custom_domain` (0027) serves on, from the tenant's publish state and its plan. */
export function domainGate(sub: DomainSub, publish: PublishState): DomainGate {
  if (!(publish.status === "live" && publish.publishedAt !== null && servesPlanState(sub.state))) return { ok: false, reason: "not_live" };
  if (sub.live !== true) return { ok: false, reason: "plan" };
  return { ok: true };
}

export function domainsAvailable(sub: DomainSub, publish: PublishState): boolean {
  return domainGate(sub, publish).ok;
}

export async function ownerDomainView(slug: string, sub: DomainSub, deps: DomainDeps = {}): Promise<OwnerDomainView> {
  const gate = domainGate(sub, await publishStateOf(slug, deps));
  if (!gate.ok) return { kind: "not_yet", reason: gate.reason };
  const table = tableOf(deps);
  if (table === null) return { kind: "unsupported" };
  const row = await table.getForTenant(slug);
  if (!row) return { kind: "none" };
  return { kind: "connected", row, serving: await servesTenant(slug, row, deps) };
}

/** Asked only when nothing else stands between the owner and the live line. Any error is not serving. */
async function servesTenant(slug: string, row: TenantDomainRow, deps: DomainDeps): Promise<boolean> {
  if (row.status !== "verified" || row.ssl !== "issued") return false;
  try {
    return (await (deps.resolve ?? ((d: string) => resolveCustomDomain(d)))(row.domain)) === slug;
  } catch {
    return false;
  }
}

export type DomainActionResult =
  | { ok: true }
  | { ok: false; reason: "not_yet" | "unsupported" | "invalid" | "unavailable" | "has_domain" | "rate_limited" | "provider" | "none" };

async function limited(table: TenantDomainsTable, slug: string, action: "attach" | "check", limit: number, now: Date): Promise<boolean> {
  return (await table.countEventsSince(slug, action, new Date(now.getTime() - HOUR_MS))) >= limit;
}

export async function connectOwnerDomain(
  slug: string,
  actor: string,
  sub: DomainSub,
  raw: string,
  deps: DomainDeps = {},
): Promise<DomainActionResult> {
  if (!domainsAvailable(sub, await publishStateOf(slug, deps))) return { ok: false, reason: "not_yet" };
  const table = tableOf(deps);
  if (table === null) return { ok: false, reason: "unsupported" };
  const parsed = ownerDomainInput(raw, deps.env);
  if (!parsed.ok) return { ok: false, reason: parsed.reason };
  const now = (deps.now ?? (() => new Date()))();
  if (await table.getForTenant(slug)) return { ok: false, reason: "has_domain" };
  if (await limited(table, slug, "attach", ATTACH_LIMIT_PER_HOUR, now)) return { ok: false, reason: "rate_limited" };
  const domain = parsed.domain;

  try {
    await table.insert(slug, domain, now);
  } catch (error) {
    if (error instanceof DbError && error.kind === "conflict") {
      await table.logEvent(slug, { domain, action: "attach", actor, result: "unavailable", at: now });
      return { ok: false, reason: "unavailable" };
    }
    throw error;
  }

  const provider = deps.provider ?? selectDomainProvider();
  try {
    const state = await provider.attach(domain);
    await table.updateState(slug, domain, { status: state.status, records: state.records, ssl: state.ssl, at: now });
    await table.logEvent(slug, { domain, action: "attach", actor, result: state.status, at: now });
    await purgeOf(slug, deps);
    return { ok: true };
  } catch (error) {
    // The row goes again so the owner can retry; nothing was attached, or the
    // name belongs to someone else at Vercel.
    await table.remove(slug, domain);
    const kind = error instanceof DomainProviderError ? error.kind : "unavailable";
    await table.logEvent(slug, { domain, action: "attach", actor, result: `error_${kind}`, at: now });
    if (kind === "taken") return { ok: false, reason: "unavailable" };
    if (kind === "invalid") return { ok: false, reason: "invalid" };
    return { ok: false, reason: "provider" };
  }
}

export async function checkOwnerDomain(slug: string, actor: string, sub: DomainSub, deps: DomainDeps = {}): Promise<DomainActionResult> {
  if (!domainsAvailable(sub, await publishStateOf(slug, deps))) return { ok: false, reason: "not_yet" };
  return recheckTenantDomain(slug, actor, deps);
}

/**
 * The Vercel verify, config and cert read behind Check again, for the owner
 * after the live gate and for a write operator on /ops (issue #100). One
 * hourly bucket per tenant: both log `check`, so an operator's checks count
 * against the owner's 30 and the other way round.
 */
export async function recheckTenantDomain(slug: string, actor: string, deps: DomainDeps = {}): Promise<DomainActionResult> {
  const table = tableOf(deps);
  if (table === null) return { ok: false, reason: "unsupported" };
  const row = await table.getForTenant(slug);
  if (!row) return { ok: false, reason: "none" };
  const now = (deps.now ?? (() => new Date()))();
  if (await limited(table, slug, "check", CHECK_LIMIT_PER_HOUR, now)) return { ok: false, reason: "rate_limited" };
  const provider = deps.provider ?? selectDomainProvider();
  try {
    const state = await provider.check(row.domain);
    await table.updateState(slug, row.domain, { status: state.status, records: state.records, ssl: state.ssl, at: now });
    // A change of state is a change of mapping (ADR-0001): this isolate asks again.
    if (state.status !== row.status) forgetCustomDomain(row.domain);
    await table.logEvent(slug, { domain: row.domain, action: "check", actor, result: state.status, at: now });
    // Every written verify state, changed or not: status, records and cert all
    // decide whether this host serves, and a check is rate limited to 30 an hour.
    await purgeOf(slug, deps);
    return { ok: true };
  } catch (error) {
    const kind = error instanceof DomainProviderError ? error.kind : "unavailable";
    await table.logEvent(slug, { domain: row.domain, action: "check", actor, result: `error_${kind}`, at: now });
    return { ok: false, reason: "provider" };
  }
}

/** Owner or operator removal. The row goes only after Vercel lets go of the name. */
export async function removeTenantDomain(
  slug: string,
  actor: string,
  action: "remove" | "operator_remove",
  deps: DomainDeps = {},
): Promise<DomainActionResult> {
  const table = tableOf(deps);
  if (table === null) return { ok: false, reason: "unsupported" };
  const row = await table.getForTenant(slug);
  if (!row) return { ok: false, reason: "none" };
  const now = (deps.now ?? (() => new Date()))();
  const provider = deps.provider ?? selectDomainProvider();
  try {
    await provider.remove(row.domain);
  } catch (error) {
    const kind = error instanceof DomainProviderError ? error.kind : "unavailable";
    await table.logEvent(slug, { domain: row.domain, action, actor, result: `error_${kind}`, at: now });
    return { ok: false, reason: "provider" };
  }
  await table.remove(slug, row.domain);
  // ADR-0001: drop this isolate's cached answer now. The site route checks
  // the domain row on every published request it renders, so other isolates
  // refuse too; the tag purge deletes the edge copies that would skip the route.
  forgetCustomDomain(row.domain);
  await table.logEvent(slug, { domain: row.domain, action, actor, result: "removed", at: now });
  await purgeOf(slug, deps);
  return { ok: true };
}

import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { ownerDomainInput } from "@/lib/domains/host";
import { DbError, type TenantDomainRow, type TenantDomainsTable } from "@/lib/providers/db";
import { DomainProviderError, selectDomainProvider, type DomainProvider } from "@/lib/providers/domains";

/**
 * The owner's own domain on /account (ADR-0030). Every function takes the
 * session's slug; nothing here reads a slug from the form.
 */

export const ATTACH_LIMIT_PER_HOUR = 5;
export const CHECK_LIMIT_PER_HOUR = 30;
const HOUR_MS = 3_600_000;

export interface DomainDeps {
  readonly table?: TenantDomainsTable | null;
  readonly provider?: DomainProvider;
  readonly now?: () => Date;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

function tableOf(deps: DomainDeps): TenantDomainsTable | null {
  if (deps.table !== undefined) return deps.table;
  return selectDataBackend() === "postgres" ? storeDb().tenantDomains : null;
}

/**
 * A domain can be connected only once the site is published and the plan is
 * active in live mode: the same conditions `resolve_custom_domain` serves on,
 * so the section never says Connected for a domain that would not serve.
 */
export function domainsAvailable(sub: DomainSub): boolean {
  return sub.state === "active" && sub.publishedAt !== null && sub.live === true;
}

type DomainSub = Pick<SubscriptionRecord, "state" | "publishedAt" | "live">;

export type OwnerDomainView =
  | { kind: "not_yet" }
  | { kind: "unsupported" }
  | { kind: "none" }
  | { kind: "connected"; row: TenantDomainRow };

export async function ownerDomainView(slug: string, sub: DomainSub, deps: DomainDeps = {}): Promise<OwnerDomainView> {
  if (!domainsAvailable(sub)) return { kind: "not_yet" };
  const table = tableOf(deps);
  if (table === null) return { kind: "unsupported" };
  const row = await table.getForTenant(slug);
  return row ? { kind: "connected", row } : { kind: "none" };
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
  if (!domainsAvailable(sub)) return { ok: false, reason: "not_yet" };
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
    await table.updateState(slug, domain, { status: state.status, records: state.records, at: now });
    await table.logEvent(slug, { domain, action: "attach", actor, result: state.status, at: now });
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
  if (!domainsAvailable(sub)) return { ok: false, reason: "not_yet" };
  const table = tableOf(deps);
  if (table === null) return { ok: false, reason: "unsupported" };
  const row = await table.getForTenant(slug);
  if (!row) return { ok: false, reason: "none" };
  const now = (deps.now ?? (() => new Date()))();
  if (await limited(table, slug, "check", CHECK_LIMIT_PER_HOUR, now)) return { ok: false, reason: "rate_limited" };
  const provider = deps.provider ?? selectDomainProvider();
  try {
    const state = await provider.check(row.domain);
    await table.updateState(slug, row.domain, { status: state.status, records: state.records, at: now });
    await table.logEvent(slug, { domain: row.domain, action: "check", actor, result: state.status, at: now });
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
  await table.logEvent(slug, { domain: row.domain, action, actor, result: "removed", at: now });
  return { ok: true };
}

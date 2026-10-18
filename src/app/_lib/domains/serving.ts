import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { isOwnDomain, normalizeRequestHost, splitWww } from "@/lib/domains/host";
import type { TenantDomainsTable } from "@/lib/providers/db";

/**
 * The site route's second lock on a custom domain (ADR-0030, ADR-0035).
 *
 * The middleware keeps a positive `resolve_custom_domain` answer for up to
 * 60 s per isolate, and a removal drops it only in the isolate that ran the
 * removal. So on every published request for a host that is not ours, the
 * route reads the tenant's own domain row: it must still be this host's apex
 * and still be verified. A removed or downgraded domain is refused on the
 * next request on every isolate. Our own hosts (the tenant's subdomain) are
 * decided by `resolve_published_tenant`, which never caches a yes.
 *
 * Answers "serve", "refuse" (the plain 404) or throws, which the route turns
 * into its retry page.
 */
export async function customDomainStillServes(
  slug: string,
  rawHost: string | null,
  deps: { readonly table?: TenantDomainsTable | null; readonly env?: Readonly<Record<string, string | undefined>> } = {},
): Promise<"serve" | "refuse"> {
  const host = normalizeRequestHost(rawHost);
  if (host === null) return "refuse";
  if (isOwnDomain(host, deps.env)) return "serve";
  const table = deps.table !== undefined ? deps.table : selectDataBackend() === "postgres" ? storeDb().tenantDomains : null;
  if (table === null) return "refuse";
  const row = await table.getForTenant(slug);
  return row !== null && row.domain === splitWww(host).apex && row.status === "verified" ? "serve" : "refuse";
}

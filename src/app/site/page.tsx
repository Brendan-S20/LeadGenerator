import { headers } from "next/headers";

/**
 * Tenant site rendering. The host arrives from the middleware, never from the
 * URL path, and the tenant lookup happens here against the tenants table.
 *
 * Two rules for whoever fills this in:
 *   1. Render only from business_facts and the published site version. Never
 *      from fact_candidates, and never from a live third-party call. ADR-0003.
 *   2. The host-to-tenant cache invalidates on domain change, explicitly. A
 *      stale entry serves one customer's site on another customer's domain,
 *      which is the worst defect this system can produce. It has a test.
 */
export default async function TenantSite() {
  const h = await headers();
  const host = h.get("x-northlight-host");
  const slug = h.get("x-northlight-slug");

  return (
    <main>
      <h1>Tenant renderer</h1>
      <p>host: {host ?? "unknown"}</p>
      <p>slug: {slug ?? "custom domain"}</p>
    </main>
  );
}

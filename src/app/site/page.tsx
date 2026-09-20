import type { Metadata } from "next";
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
 *
 * Reaching this component on a preview subdomain already means the share token
 * was verified in the middleware. Nothing here re-checks it, and nothing here
 * may take a tenant identifier from anywhere except the two headers below,
 * which the middleware overwrites on every request.
 */

async function tenantContext(): Promise<{ host: string | null; slug: string | null }> {
  const h = await headers();
  return { host: h.get("x-northlight-host"), slug: h.get("x-northlight-slug") };
}

export async function generateMetadata(): Promise<Metadata> {
  // Second lock on the same door. The middleware sets X-Robots-Tag on the
  // response; this puts the same instruction in the document, so a preview
  // stays out of the index even if it is ever served through a path that does
  // not run the middleware. INV-10.
  //
  // It is unconditional because nothing served here is published yet. The
  // agent that adds the tenants lookup makes it conditional on a real
  // `published_at`, and on nothing else. A site is indexable because the
  // customer paid and published, never because the code could not tell.
  return { robots: { index: false, follow: false } };
}

export default async function TenantSite() {
  const { host, slug } = await tenantContext();

  return (
    <main>
      <h1>Tenant renderer</h1>
      <p>host: {host ?? "unknown"}</p>
      <p>slug: {slug ?? "custom domain"}</p>
      {slug ? <p>state: unpublished preview, noindex, share token verified</p> : null}
    </main>
  );
}

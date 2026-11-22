import { dangerouslyDeleteByTag } from "@vercel/functions";

/**
 * Issue #283: the edge cache for a PUBLISHED tenant's page.
 *
 * What is cached, and only this: the 200 document of a published tenant page
 * that carries no live form or cart (`servePublished`), on the tenant's own
 * subdomain or custom domain. The CDN keys it by host and path, so one tenant's
 * page can never answer another's host.
 *
 * Why an unpublish still lands at once: the middleware runs BEFORE the CDN on
 * every request and asks `resolve_published_tenant` each time (a yes is never
 * cached there, `lib/domains/published.ts`). A tenant that stopped being
 * published never reaches the rewrite, so it gets the gate's `no-store` 404
 * whatever the CDN holds. The tag purge below is the second lock: it deletes
 * the stored copy on a publish, unpublish, take-down, photo swap, gallery
 * removal, index revoke, or custom-domain removal or verify-state change, so a
 * republish never replays an older page.
 *
 * Everything else stays `no-store, private`: token-gated previews, unpublished
 * tenants, refusals, errors, shop, cart, forms, sitemap and robots.
 */

/** `s-maxage` is how long the CDN serves without asking; the stale window serves while it refetches. */
export const PUBLISHED_PAGE_S_MAXAGE = 60;
export const PUBLISHED_PAGE_STALE_WHILE_REVALIDATE = 60;

/**
 * `max-age=0`: browsers always revalidate, only the shared cache keeps it.
 * A deliberate pair with the cache tag header; see `tenantCacheHeaders`.
 */
export const PUBLISHED_PAGE_CACHE_CONTROL = `public, max-age=0, s-maxage=${PUBLISHED_PAGE_S_MAXAGE}, stale-while-revalidate=${PUBLISHED_PAGE_STALE_WHILE_REVALIDATE}`;

/** The one cache tag every cached response of a tenant carries. */
export function tenantCacheTag(slug: string): string {
  return `tenant:${slug}`;
}

/** The CDN's tag header (Vercel strips it before the response leaves). */
export const CACHE_TAG_HEADER = "vercel-cache-tag";

/** The response headers that make a published page edge-cacheable and purgeable by tenant. */
export function tenantCacheHeaders(slug: string): Record<string, string> {
  return { "cache-control": PUBLISHED_PAGE_CACHE_CONTROL, [CACHE_TAG_HEADER]: tenantCacheTag(slug) };
}

const PURGE_DEADLINE_MS = 2_000;

type Purge = (tag: string) => Promise<void>;

/**
 * The default purge DELETES the tagged copies at once. `invalidateByTag` would
 * only mark them stale, and the next visitor would still be served the old page
 * while a background refetch runs; after an unpublish, a photo swap, a gallery
 * removal, an index revoke or a domain change that is the wrong page. With the
 * default `revalidationDeadlineSeconds` of 0, `dangerouslyDeleteByTag` removes
 * the copy immediately, so the next request is rendered fresh.
 */
export const deleteTenantTag: Purge = (tag) => dangerouslyDeleteByTag(tag);

/**
 * Deletes every cached page of a tenant, now (not a stale mark). Never throws and never blocks a
 * publish, unpublish or promote for longer than the deadline: a failed purge is
 * logged and the page ages out within `s-maxage` plus the stale window, and the
 * middleware's published check already keeps an unpublished tenant off the
 * cached copy. Off Vercel (local, tests) there is no CDN and this is a no-op.
 */
export async function purgeTenantCache(slug: string, purge: Purge = deleteTenantTag): Promise<boolean> {
  if (!process.env.VERCEL_ENV && purge === deleteTenantTag) return false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      purge(tenantCacheTag(slug)),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("purge deadline")), PURGE_DEADLINE_MS);
      }),
    ]);
    return true;
  } catch (error) {
    console.error(`tenant cache purge failed for ${slug}: ${error instanceof Error ? error.message : "unknown error"}`);
    return false;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

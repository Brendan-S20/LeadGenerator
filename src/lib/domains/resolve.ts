/**
 * Custom domain to tenant resolution for the middleware (ADR-0030).
 *
 * Edge-safe: plain fetch to one Postgres function, `resolve_custom_domain`
 * (migration 0027), which answers a slug only when the domain is verified, the
 * tenant is live and published, and its subscription is active in live mode.
 * Every other case, and every error, timeout or malformed answer, resolves to
 * null and the middleware refuses with the plain 404. Nothing here decides
 * servability on its own: the rule lives in the one SQL function.
 *
 * Caching: answers are kept per isolate for POSITIVE_TTL_MS, misses for
 * NEGATIVE_TTL_MS. Errors are not cached. Removing a domain, pausing or
 * canceling therefore stops serving within POSITIVE_TTL_MS on every isolate;
 * there is no cross-isolate purge. A shorter window means more lookups.
 */

import { assertDbConfigSafeUnderTest, assertTestRequestSafe } from "@/lib/env/prod-guard";

export const POSITIVE_TTL_MS = 60_000;
export const NEGATIVE_TTL_MS = 30_000;
export const LOOKUP_DEADLINE_MS = 1_500;
const CACHE_MAX = 2_000;
const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

export interface ResolveDeps {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
}

interface Entry {
  readonly slug: string | null;
  readonly until: number;
}

const cache = new Map<string, Entry>();

/** Test hook: forget every cached answer. */
export function clearDomainCache(): void {
  cache.clear();
}

/**
 * Forget one host's cached answer (ADR-0001's explicit invalidation). Called
 * when the owner or an operator removes a domain, so this isolate looks it up
 * again on the next request. Other isolates still age out within
 * POSITIVE_TTL_MS; the site route's own domain check closes that window.
 */
export function forgetCustomDomain(host: string): void {
  cache.delete(host);
}

function remember(host: string, slug: string | null, now: number): void {
  if (cache.size >= CACHE_MAX) {
    const first = cache.keys().next().value;
    if (first !== undefined) cache.delete(first);
  }
  cache.set(host, { slug, until: now + (slug === null ? NEGATIVE_TTL_MS : POSITIVE_TTL_MS) });
}

/**
 * The tenant slug a normalized apex host serves, or null. `host` must already
 * be the output of `normalizeRequestHost` and `splitWww(...).apex`.
 */
export async function resolveCustomDomain(host: string, deps: ResolveDeps = {}): Promise<string | null> {
  const env = deps.env ?? process.env;
  const now = (deps.now ?? Date.now)();
  const hit = cache.get(host);
  if (hit && hit.until > now) return hit.slug;

  if ((env.DATA_BACKEND ?? "").trim() !== "postgres") return null;
  const base = env.SUPABASE_URL?.trim();
  const key = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!base || !key || !/^https:\/\//.test(base)) return null;

  // #96, #223: under vitest, refuse the live project and any unanswered
  // request to a hosted host before it leaves. Outside the try, so the
  // refusal throws instead of reading as a miss.
  const url = `${base.replace(/\/+$/, "")}/rest/v1/rpc/resolve_custom_domain`;
  assertDbConfigSafeUnderTest(base, key);
  assertTestRequestSafe(url, deps.fetch);
  const doFetch = deps.fetch ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LOOKUP_DEADLINE_MS);
  try {
    const res = await doFetch(url, {
      method: "POST",
      headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ p_domain: host }),
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    let slug: string | null;
    if (body === null) slug = null;
    else if (typeof body === "string" && SLUG.test(body)) slug = body;
    else return null;
    remember(host, slug, now);
    return slug;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

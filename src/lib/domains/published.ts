/**
 * Whether `<slug>.customerready.app` serves as a published site, for the
 * middleware (ADR-0034). Edge-safe: plain fetch to one Postgres function,
 * `resolve_published_tenant` (migration 0032), which answers the
 * subscription's mode ('live' or 'test') only when the tenant is `live` with
 * `published_at` set and its subscription is `active`. Every other case, and
 * every error, timeout or malformed answer, is null, and the middleware keeps
 * today's share-token gate. Nothing here decides servability on its own: the
 * rule lives in the one SQL function, as ADR-0030 does for custom domains.
 *
 * CACHING (ADR-0001). A yes is never cached, so an unpublish (pause, cancel,
 * offboarding) takes the public site down on the very next request on every
 * isolate, with no purge channel to forget. A no is kept per isolate for
 * NEGATIVE_TTL_MS: the slug comes from the Host label itself, so a stale no
 * can only keep a site behind the gate a little longer after it publishes,
 * never serve one tenant on another's host. A 4xx (the function not there
 * yet) is kept the same way; a 5xx, a timeout or a thrown fetch is not.
 *
 * This module imports nothing, so the Edge bundle stays small.
 */

import { assertDbConfigSafeUnderTest, assertTestRequestSafe } from "@/lib/env/prod-guard";

/**
 * A test-mode plan (Stripe test mode, `subscriptions.live = false`) may serve
 * a published site only while this is true. False: a test-mode plan never
 * publishes and never serves without the share token (ADR-0034 decision 4).
 * The publish step reads the same constant, so the two cannot disagree.
 * Turning it on is a reviewed commit, for a test deployment only.
 */
export const PUBLISH_TEST_MODE_ALLOWED = false as boolean;

export const NEGATIVE_TTL_MS = 30_000;
export const LOOKUP_DEADLINE_MS = 1_500;
const CACHE_MAX = 2_000;
const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

export type PublishedMode = "live" | "test";

export interface PublishedDeps {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
  /** Omitted, `PUBLISH_TEST_MODE_ALLOWED`. */
  readonly allowTestMode?: boolean;
}

const misses = new Map<string, number>();

/** Test hook: forget every cached miss. */
export function clearPublishedCache(): void {
  misses.clear();
}

function rememberMiss(slug: string, now: number): void {
  if (misses.size >= CACHE_MAX) {
    const first = misses.keys().next().value;
    if (first !== undefined) misses.delete(first);
  }
  misses.set(slug, now + NEGATIVE_TTL_MS);
}

/** The mode a published tenant serves in, or null. Postgres mode only: files mode never serves a public site. */
export async function resolvePublishedTenant(slug: string, deps: PublishedDeps = {}): Promise<PublishedMode | null> {
  if (!SLUG.test(slug)) return null;
  const env = deps.env ?? process.env;
  const now = (deps.now ?? Date.now)();
  const until = misses.get(slug);
  if (until !== undefined && until > now) return null;

  if ((env.DATA_BACKEND ?? "").trim() !== "postgres") return null;
  const base = env.SUPABASE_URL?.trim();
  const key = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!base || !key || !/^https:\/\//.test(base)) return null;

  // #96, #223: under vitest, refuse the live project and any unanswered
  // request to a hosted host before it leaves. Outside the try, so the
  // refusal throws instead of reading as a miss.
  const url = `${base.replace(/\/+$/, "")}/rest/v1/rpc/resolve_published_tenant`;
  assertDbConfigSafeUnderTest(base, key);
  assertTestRequestSafe(url, deps.fetch);
  const doFetch = deps.fetch ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LOOKUP_DEADLINE_MS);
  try {
    const res = await doFetch(url, {
      method: "POST",
      headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ p_slug: slug }),
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) {
      // A 4xx is configuration, not weather: before 0032 is applied PostgREST
      // answers 404 for the function on every call. Kept as a miss, which is
      // the gate. A 5xx is never kept.
      if (res.status >= 400 && res.status < 500) rememberMiss(slug, now);
      return null;
    }
    const body: unknown = await res.json();
    if (body === "live" || body === "test") {
      misses.delete(slug);
      return body;
    }
    if (body === null) rememberMiss(slug, now);
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Whether the host serves the published site with no share token: a live plan, or a test plan only while allowed. */
export async function isPublicTenant(slug: string, deps: PublishedDeps = {}): Promise<boolean> {
  const mode = await resolvePublishedTenant(slug, deps);
  if (mode === "live") return true;
  return mode === "test" && (deps.allowTestMode ?? PUBLISH_TEST_MODE_ALLOWED);
}

import { tenantSiteUrl } from "@/app/_lib/directory/profile";

/**
 * Issue #41, "Live public URL": after a publish, one anonymous read of the
 * tenant's own address, so ops learns at once whether the site really serves
 * there (200, no redirect to the share-token gate). It is a report only: it
 * never decides the publish, never throws, and never follows a redirect (a
 * 3xx means the host is still gating). Read-only: a single GET with no cookie.
 */

export type LiveCheck = "ok" | "gated" | "not_200" | "unreachable";

export interface LiveCheckDeps {
  readonly fetch?: (url: string, init: RequestInit) => Promise<Pick<Response, "status">>;
  readonly timeoutMs?: number;
}

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

export async function checkLiveUrl(slug: string, deps: LiveCheckDeps = {}): Promise<LiveCheck> {
  if (!SLUG.test(slug)) return "unreachable";
  const doFetch = deps.fetch ?? ((url, init) => fetch(url, init));
  try {
    const res = await doFetch(tenantSiteUrl(slug), {
      method: "GET",
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(deps.timeoutMs ?? 5000),
    });
    if (res.status === 200) return "ok";
    if (res.status >= 300 && res.status < 400) return "gated";
    return "not_200";
  } catch {
    return "unreachable";
  }
}

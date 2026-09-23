import { scanText, type MapsContentHit } from "@/lib/compliance/maps-content-scan";
import { DiscoverResult, type FactCandidate, type Refusal } from "@/lib/schemas/discover";
import { refuseOrigin, registeredDomain, type OriginRefusal } from "./domain";
import { collate, extractPage, SERVICE_CHILD, SERVICES_HUB } from "./extract";
import { anchors } from "./html";
import {
  PoliteFetcher,
  realClock,
  type BudgetReason,
  type Clock,
  type DomainLimiter,
  type FetcherConfig,
  type Transport,
} from "./fetcher";

/**
 * DISCOVER, stage 1. docs/02-architecture.md section 4, INV-23.
 *
 * `discover(originUrl)` crawls a business's own website and returns atomic
 * fact candidates with per-field provenance, plus a crawl log. It never writes
 * anything; `store.ts` is the writer. It reads no database, calls no model, and
 * touches no Google surface.
 *
 * The pointer rule. INV-22's 2026-09-23 ruling permits a lead row's
 * `website_url` to be read in process to decide which origin to visit, and
 * nothing more. So the argument is reduced to scheme and host on entry: the
 * path, query and fragment the caller supplied are discarded before the first
 * request, the crawl starts at `/`, and the log carries the registered domain
 * and page paths only. No error thrown from here quotes the argument.
 *
 * What gets visited. The home page, then the obvious pages its own links name:
 * about, contact, the services hub, a service area page, and the services
 * hub's direct children. Nothing else, and never more than the fetcher's page
 * cap. A disallowed path is not visited and not routed around.
 *
 * On the way out, every candidate is scanned with the same Maps-content scanner
 * that guards the fixture tree and the handoff channel. A hit throws: a crawl
 * that produced a place id or a Maps URI has gone somewhere it must not, and
 * failing loudly is the only acceptable response. INV-21, INV-22.
 */

export class CrawlRefusedError extends Error {
  constructor(readonly refusal: OriginRefusal) {
    super(
      `DISCOVER refused the origin before any request: ${refusal.kind}${
        refusal.kind === "not_own_site" ? `. ${refusal.why}` : ""
      }`,
    );
    this.name = "CrawlRefusedError";
  }
}

export class MapsContentInCrawlError extends Error {
  // Compliance merge condition F2, 2026-09-23: the error carries marker
  // classes and a count only, as properties as well as in the message. The
  // hit excerpts are Maps content and the scan label carries the lead's
  // domain; retaining either on the error object would put them in any
  // caller's error logging via Node's property inspection.
  readonly markerClasses: string[];
  readonly hitCount: number;
  constructor(hits: MapsContentHit[]) {
    const classes = [...new Set(hits.map((h) => h.markerClass))].sort();
    super(
      `DISCOVER output carries Google Maps content and was not returned. ` +
        `${hits.length} hit(s), marker classes: ${classes.join(", ")}`,
    );
    this.markerClasses = classes;
    this.hitCount = hits.length;
    this.name = "MapsContentInCrawlError";
  }
}

export interface DiscoverOptions {
  transport?: Transport;
  limiter?: DomainLimiter;
  clock?: Clock;
  config?: Partial<FetcherConfig>;
  /** Candidate lifetime. Defaults to INV-10's 90 day unclaimed-preview window. */
  candidateTtlDays?: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The pages INV-23's page cap names, in visit order. */
const FOLLOW: readonly RegExp[] = [
  /^\/(?:about|about-us|our-story|our-company|company|who-we-are)\/?$/i,
  /^\/(?:contact|contact-us|get-in-touch|location|locations)\/?$/i,
  SERVICES_HUB,
  /^\/(?:service-area|service-areas|areas-we-serve|areas-served)\/?$/i,
  SERVICE_CHILD,
];

const NOT_A_PAGE = /\.(?:pdf|jpe?g|png|gif|webp|svg|ico|zip|docx?|xlsx?|pptx?|mp[34]|mov|avi|css|js|json|xml|txt)$/i;

function pathKey(pathname: string): string {
  return pathname.length > 1 ? pathname.replace(/\/+$/, "").toLowerCase() : "/";
}

/**
 * Same-site links matching FOLLOW, ordered by FOLLOW then by document order,
 * with query and fragment dropped so a tracking parameter cannot mint a new
 * page.
 */
export function followUps(html: string, pageUrl: string, scope: string, patterns: readonly RegExp[] = FOLLOW): URL[] {
  const base = new URL(pageUrl);
  const buckets: URL[][] = patterns.map(() => []);
  const seen = new Set<string>();
  for (const a of anchors(html)) {
    let u: URL;
    try {
      u = new URL(a.href, base);
    } catch {
      continue;
    }
    if (u.protocol !== "http:" && u.protocol !== "https:") continue;
    if (registeredDomain(u.hostname) !== scope) continue;
    if (NOT_A_PAGE.test(u.pathname)) continue;
    const key = `${u.host}${pathKey(u.pathname)}`;
    if (seen.has(key)) continue;
    const bucket = patterns.findIndex((re) => re.test(u.pathname));
    if (bucket === -1) continue;
    seen.add(key);
    buckets[bucket]?.push(new URL(u.pathname, u.origin));
  }
  return buckets.flat();
}

function stopFor(budget: BudgetReason | undefined): "page_cap" | "byte_cap" | "deadline" {
  return budget ?? "page_cap";
}

export async function discover(originUrl: string, options: DiscoverOptions = {}): Promise<DiscoverResult> {
  let parsed: URL;
  try {
    parsed = new URL(originUrl);
  } catch {
    throw new CrawlRefusedError({ kind: "not_a_url" });
  }
  const refusal = refuseOrigin(parsed);
  if (refusal) throw new CrawlRefusedError(refusal);

  // Scheme and host only. Everything else the caller handed in stops here.
  const origin = new URL("/", `${parsed.protocol}//${parsed.host}`);
  const scope = registeredDomain(origin.hostname);
  const clock = options.clock ?? realClock;
  const ttlMs = (options.candidateTtlDays ?? 90) * DAY_MS;
  const fetcher = new PoliteFetcher({
    scope,
    transport: options.transport,
    limiter: options.limiter,
    clock,
    config: options.config,
  });
  const startedAt = clock.now();

  const found: FactCandidate[] = [];
  const refusals: Refusal[] = [];
  const visited = new Set<string>();
  let stoppedBy: DiscoverResult["log"]["stoppedBy"] = "completed";

  const visit = async (url: URL, isHome: boolean): Promise<{ html: string; url: string } | "stop" | null> => {
    const key = `${url.host}${pathKey(url.pathname)}`;
    if (visited.has(key)) return null;
    visited.add(key);
    const page = await fetcher.get(url.toString());
    if (page.outcome === "budget_exhausted") {
      stoppedBy = stopFor(page.budget);
      return "stop";
    }
    if (page.outcome !== "fetched") return null;
    const finalUrl = new URL(page.url);
    visited.add(`${finalUrl.host}${pathKey(finalUrl.pathname)}`);
    const now = clock.now();
    const stamp = { crawledAt: new Date(now).toISOString(), expiresAt: new Date(now + ttlMs).toISOString() };
    const extraction = extractPage({ url: page.url, html: page.html, isHome }, stamp);
    found.push(...extraction.candidates);
    refusals.push(...extraction.refusals);
    return { html: page.html, url: page.url };
  };

  const home = await visit(origin, true);
  if (home === null) {
    const first = fetcher.pages[0];
    stoppedBy = first?.outcome === "robots_disallowed" ? "robots_disallowed_home" : "home_unavailable";
  } else if (home !== "stop") {
    const queue = followUps(home.html, home.url, scope);
    for (let i = 0; i < queue.length; i += 1) {
      const next = queue[i];
      if (!next) continue;
      const page = await visit(next, false);
      if (page === "stop") break;
      // The services hub's own children join the queue; nothing below them does.
      if (page && SERVICES_HUB.test(next.pathname)) {
        for (const child of followUps(page.html, page.url, scope, [SERVICE_CHILD])) queue.push(child);
      }
    }
  }

  const candidates = collate(found);

  // Maps-content scan on output, before anything is returned. INV-21, INV-22.
  const hits = scanText(JSON.stringify(candidates, null, 2), `discover:${scope}`);
  if (hits.length > 0) throw new MapsContentInCrawlError(hits);

  const finishedAt = clock.now();
  return DiscoverResult.parse({
    domain: scope,
    candidates,
    log: {
      domain: scope,
      userAgent: fetcher.config.userAgent,
      startedAt: new Date(startedAt).toISOString(),
      finishedAt: new Date(finishedAt).toISOString(),
      durationMs: finishedAt - startedAt,
      requests: fetcher.requests,
      bytes: fetcher.bytes,
      stoppedBy,
      robots: [...fetcher.robotsDecisions],
      pages: [...fetcher.pages],
      refusals,
    },
  });
}

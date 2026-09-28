import { scanText, type MapsContentHit } from "@/lib/compliance/maps-content-scan";
import {
  DiscoverResult,
  type CrawlPage,
  type DiscoveredVia,
  type FactCandidate,
  type Refusal,
  type RobotsDecision,
} from "@/lib/schemas/discover";
import { refuseOrigin, registeredDomain, vetResolvedHost, type OriginRefusal, type Resolver } from "./domain";
import { collate, extractPage, valueKey } from "./extract";
import {
  loggedPath,
  PoliteFetcher,
  realClock,
  resolverFor,
  type BudgetReason,
  type Clock,
  type DomainLimiter,
  type FetcherConfig,
  type Transport,
} from "./fetcher";
import { parseSitemap } from "./html";
import {
  CORE_KINDS,
  linkTargets,
  pageKey,
  PROBES,
  sitemapChildren,
  sitemapTargets,
  TARGET_KINDS,
  TargetBook,
  type Target,
  type TargetKind,
} from "./targets";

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
 * What gets visited (`targets.ts` owns the vocabulary). The home page first.
 * Then the obvious pages, found three ways, each only when the one before
 * left a gap, and each logged per page as `discoveredVia`:
 * 1. Links: nav, header and footer structures and the page body, on the home
 *    page and on every target page fetched after it, matched by path segment.
 * 2. The sitemap, when links did not name an about, a contact and a services
 *    page: the robots-declared sitemap or `/sitemap.xml`, and one child of a
 *    sitemap index, at most two sitemap requests, at most six pages taken.
 * 3. Probes, when fewer than three pages were fetched after both: `/about`,
 *    `/contact`, `/services` and their `.html` forms.
 * Every request from every source goes through the one fetcher, so robots,
 * the rate limit, the byte caps, the deadline and the page cap bind them all
 * identically. A disallowed path is not visited and not routed around.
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

/**
 * What a watcher sees, as it happens. Every event carries what the crawl log
 * records (paths, outcomes, reason codes), plus, for an admitted candidate,
 * its value: a crawled own-site fact that has passed the schema. A refusal
 * never carries the refused value, here or anywhere. Delivered in process
 * only; this module writes nothing and prints nothing.
 */
export type DiscoverEvent =
  | { type: "robots"; decision: RobotsDecision }
  | { type: "page"; page: CrawlPage }
  | { type: "discovery"; source: "links" | "sitemap" | "probe"; path: string; queued: number }
  | { type: "candidate"; candidate: FactCandidate; path: string }
  | { type: "refusal"; refusal: Refusal };

export interface DiscoverOptions {
  transport?: Transport;
  /** Required with an injected transport, so a test never resolves a real name; the system resolver otherwise. */
  resolver?: Resolver;
  limiter?: DomainLimiter;
  clock?: Clock;
  config?: Partial<FetcherConfig>;
  /** Candidate lifetime. Defaults to INV-10's 90 day unclaimed-preview window. */
  candidateTtlDays?: number;
  /** Live events for the operator CLI. A throwing handler is ignored. */
  onEvent?: (event: DiscoverEvent) => void;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Same-site target links on one page, as URLs in visit order. Kept for
 * callers of the sprint j API; the crawl itself uses `linkTargets`, which also
 * says how each link was found.
 */
export function followUps(html: string, pageUrl: string, scope: string): URL[] {
  return linkTargets(html, pageUrl, scope).map((t) => t.url);
}

/** A crawl that found fewer pages than this, after links and the sitemap, tries the common paths. */
export const PROBE_BELOW_PAGES = 3;

/** Sitemap documents per crawl: a root, and one child when the root is an index. */
export const SITEMAP_DOCUMENTS = 2;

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
  // L5: a public-looking name that resolves to a private address is refused
  // before any request, as a private host. The fetcher checks again before
  // every request and redirect hop, because a name can change its answer.
  const resolver = resolverFor(options);
  const vetted = await vetResolvedHost(parsed.hostname, resolver);
  if (!vetted.ok && vetted.reason === "private_address") throw new CrawlRefusedError({ kind: "private_host" });

  // Scheme and host only. Everything else the caller handed in stops here.
  const origin = new URL("/", `${parsed.protocol}//${parsed.host}`);
  const scope = registeredDomain(origin.hostname);
  const clock = options.clock ?? realClock;
  const ttlMs = (options.candidateTtlDays ?? 90) * DAY_MS;
  const emit = (event: DiscoverEvent) => {
    if (!options.onEvent) return;
    try {
      options.onEvent(event);
    } catch {
      // A watcher cannot change the crawl.
    }
  };
  const fetcher = new PoliteFetcher({
    scope,
    transport: options.transport,
    resolver,
    limiter: options.limiter,
    clock,
    config: options.config,
    observer: {
      robots: (decision) => emit({ type: "robots", decision }),
      page: (page) => emit({ type: "page", page }),
    },
  });
  const startedAt = clock.now();

  const found: FactCandidate[] = [];
  const refusals: Refusal[] = [];
  const announced = new Set<string>();
  const visited = new Set<string>();
  const book = new TargetBook();
  const queue: Target[] = [];
  const fetchedKinds = new Set<TargetKind>();
  let fetchedPages = 0;
  let stoppedBy: DiscoverResult["log"]["stoppedBy"] = "completed";
  let stopped = false;

  const keyOf = pageKey;

  const visit = async (url: URL, via: DiscoveredVia, isHome: boolean): Promise<{ html: string; url: string } | null> => {
    if (stopped) return null;
    const key = keyOf(url);
    if (visited.has(key)) return null;
    visited.add(key);
    book.mark(url);
    const page = await fetcher.get(url.toString(), via);
    if (page.outcome === "budget_exhausted") {
      stoppedBy = stopFor(page.budget);
      stopped = true;
      return null;
    }
    if (page.outcome !== "fetched") return null;
    const finalUrl = new URL(page.url);
    visited.add(keyOf(finalUrl));
    book.mark(finalUrl);
    fetchedPages += 1;
    const now = clock.now();
    const stamp = { crawledAt: new Date(now).toISOString(), expiresAt: new Date(now + ttlMs).toISOString() };
    const extraction = extractPage({ url: page.url, html: page.html, isHome }, stamp);
    // Maps-content scan per page, before any candidate is announced to a
    // watcher: the end-of-crawl scan below guards the result, and this one
    // guards the event stream, which the operator CLI prints as it arrives.
    // A hit stops the crawl here, before another request is made.
    const pageHits = scanText(JSON.stringify(extraction.candidates), `discover:${scope}`);
    if (pageHits.length > 0) throw new MapsContentInCrawlError(pageHits);
    const path = loggedPath(finalUrl);
    for (const candidate of extraction.candidates) {
      const k = valueKey(candidate);
      if (announced.has(k)) continue;
      announced.add(k);
      emit({ type: "candidate", candidate, path });
    }
    for (const refusal of extraction.refusals) emit({ type: "refusal", refusal });
    found.push(...extraction.candidates);
    refusals.push(...extraction.refusals);
    return { html: page.html, url: page.url };
  };

  /** Admit targets through the book, keep the queue in kind order, and say how many joined. */
  const enqueue = (targets: Target[], source: "links" | "sitemap" | "probe", from: URL) => {
    let queued = 0;
    for (const t of targets) {
      if (visited.has(keyOf(t.url)) || !book.admit(t)) continue;
      queue.push(t);
      queued += 1;
    }
    queue.sort((a, b) => TARGET_KINDS.indexOf(a.kind) - TARGET_KINDS.indexOf(b.kind));
    if (queued > 0 || source !== "links") emit({ type: "discovery", source, path: loggedPath(from), queued });
  };

  const drain = async () => {
    while (!stopped) {
      const next = queue.shift();
      if (!next) return;
      const page = await visit(next.url, next.via, false);
      if (!page) continue;
      fetchedKinds.add(next.kind);
      // Every fetched target page is read for more targets: an About page's
      // nav often names the Contact page the home page's script-built menu
      // hid. The book's per-kind caps and the page cap bound the result.
      enqueue(linkTargets(page.html, page.url, scope), "links", new URL(page.url));
    }
  };

  const coreFound = () =>
    CORE_KINDS.every((k) => book.queued(k) > 0 || fetchedKinds.has(k) || (k === "services" && book.queued("service_child") > 0));

  /**
   * The sitemap, fetched through the fetcher like any page. The robots-declared
   * one first, then `/sitemap.xml`; an index spends the second request on its
   * most page-like child. A missing, refused, oversized or malformed sitemap
   * is silently nothing.
   */
  const readSitemap = async (homeUrl: URL) => {
    const roots: string[] = [];
    for (const u of [...(await fetcher.declaredSitemaps(homeUrl.toString())).slice(0, 1), new URL("/sitemap.xml", homeUrl).toString()]) {
      if (!roots.includes(u)) roots.push(u);
    }
    let documents = 0;
    const fetchXml = async (target: string): Promise<string | null> => {
      if (stopped || documents >= SITEMAP_DOCUMENTS) return null;
      documents += 1;
      const res = await fetcher.getSitemap(target);
      if (res.outcome === "budget_exhausted") {
        stoppedBy = stopFor(res.budget);
        stopped = true;
        return null;
      }
      return res.outcome === "fetched" ? res.html : null;
    };
    for (const root of roots) {
      const xml = await fetchXml(root);
      if (xml === null) continue;
      const direct = sitemapTargets(xml, scope);
      if (direct.length > 0) return enqueue(direct, "sitemap", new URL(root));
      const child = sitemapChildren(xml, scope)[0];
      if (child) {
        const childXml = await fetchXml(child.toString());
        return enqueue(childXml === null ? [] : sitemapTargets(childXml, scope), "sitemap", child);
      }
      // A well-formed sitemap that names none of the targets is an answer.
      if (parseSitemap(xml).kind !== "unknown") return enqueue([], "sitemap", new URL(root));
    }
  };

  const probe = async (homeUrl: URL) => {
    emit({ type: "discovery", source: "probe", path: "/", queued: PROBES.reduce((n, p) => n + (fetchedKinds.has(p.kind) ? 0 : p.paths.length), 0) });
    for (const { kind, paths } of PROBES) {
      if (fetchedKinds.has(kind)) continue;
      for (const path of paths) {
        if (stopped) return;
        const url = new URL(path, homeUrl);
        const page = await visit(url, "probe", false);
        if (!page) continue;
        fetchedKinds.add(kind);
        enqueue(linkTargets(page.html, page.url, scope), "links", new URL(page.url));
        await drain();
        break;
      }
    }
  };

  const home = await visit(origin, "home", true);
  if (home === null) {
    if (!stopped) {
      const first = fetcher.pages[0];
      stoppedBy = first?.outcome === "robots_disallowed" ? "robots_disallowed_home" : "home_unavailable";
    }
  } else {
    const homeUrl = new URL(home.url);
    enqueue(linkTargets(home.html, home.url, scope), "links", homeUrl);
    if (!coreFound()) await readSitemap(homeUrl);
    await drain();
    if (!stopped && fetchedPages < PROBE_BELOW_PAGES) await probe(homeUrl);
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

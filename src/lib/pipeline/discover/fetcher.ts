import type { CrawlPage, DiscoveredVia, PageOutcome, RobotsDecision } from "@/lib/schemas/discover";
import type { LookupFunction } from "node:net";
import { hostLabel, refuseOrigin, registeredDomain, systemResolver, vetResolvedHost, type Resolver } from "./domain";
import { ALLOW_ALL, DISALLOW_ALL, parseRobots, ROBOTS_MAX_BYTES, type RobotsPolicy } from "./robots";

/**
 * The polite fetcher. INV-23's enforcement paragraph asks for `robots.txt`
 * compliance and rate limiting to "live in the fetcher itself rather than in
 * caller discipline", and this is where they live:
 *
 * - robots.txt is fetched for an origin before any other request to it, and a
 *   path it disallows is never requested. There is no option to skip it, no
 *   "force" flag, and no path through `get` that does not consult it.
 * - One request in flight per registered domain, process wide. Two crawls of
 *   the same site in one process share a lane, so a second crawl cannot double
 *   the load on a small business's shared hosting.
 * - A minimum interval between requests to the same domain, measured from the
 *   end of one response to the start of the next, and lengthened to the site's
 *   own `crawl-delay` when it names a longer one.
 * - A hard page cap, a per-page byte cap, a total byte cap, a per-request
 *   timeout that covers the body as well as the headers, and a whole-crawl
 *   deadline, so a hostile or broken site cannot wedge a run.
 * - HTML only for pages. Anything else is refused on its content type before
 *   its body is read. The one exception is a sitemap, fetched through
 *   `getSitemap`, which accepts XML only, is capped smaller than a page, and
 *   counts against the same page cap: a sitemap request is a request to the
 *   business's server like any other, so it spends the same budget.
 * - Redirects are followed by hand, each hop rate limited, robots checked and
 *   scoped. A redirect off the registered domain ends that fetch: the page on
 *   the far side is not the business's own site.
 *
 * - Every request, robots and redirect hops included, first resolves the host
 *   and refuses it if any address is private, loopback, link-local, CGNAT,
 *   unique-local, reserved or a metadata endpoint (security review L5). The
 *   default transport then connects only to the addresses that check passed,
 *   so a name cannot answer public to the check and private to the connect.
 *
 * The transport and the resolver are injectable so the tests run with zero
 * network and zero DNS; injecting a transport without a resolver throws, so a
 * test can never fall through to real DNS. The default transport is Node's own
 * `http` and `https`, which are not a provider SDK; nothing here talks to a
 * model, a database, or any Google surface.
 */

/* -------------------------------------------------------------------------- */
/* Configuration                                                               */
/* -------------------------------------------------------------------------- */

/**
 * A real user agent naming Northlight, per INV-23. The product domain is not
 * registered yet (critical path in STATE.md), so no contact URL is invented
 * here; set `NORTHLIGHT_CRAWLER_CONTACT` to append one once it exists.
 */
export function defaultUserAgent(): string {
  const contact = process.env.NORTHLIGHT_CRAWLER_CONTACT;
  const tail = contact ? `; +${contact}` : "";
  return `Northlight-Discover/0.1 (facts-only crawl of a business's own website; operated by The North${tail})`;
}

export interface FetcherConfig {
  userAgent: string;
  /** Minimum gap between the end of one response and the start of the next request to the same domain. */
  minIntervalMs: number;
  /** Page and sitemap requests per crawl, redirect hops included. robots.txt is counted separately. */
  pageCap: number;
  /** robots.txt requests per crawl, redirect hops included. */
  robotsRequestCap: number;
  /** A page whose body would exceed this is refused, never parsed partially. */
  pageByteCap: number;
  /** Bytes per crawl across every response. */
  totalByteCap: number;
  /** Per request, headers and body together. */
  requestTimeoutMs: number;
  /** Whole crawl, including the waits the rate limit imposes. */
  crawlDeadlineMs: number;
  maxRedirects: number;
}

export const DEFAULT_FETCHER_CONFIG: Omit<FetcherConfig, "userAgent"> = {
  minIntervalMs: 2_000,
  pageCap: 12,
  robotsRequestCap: 6,
  pageByteCap: 2 * 1024 * 1024,
  totalByteCap: 8 * 1024 * 1024,
  requestTimeoutMs: 15_000,
  crawlDeadlineMs: 120_000,
  maxRedirects: 5,
};

/**
 * Compliance merge condition F1, 2026-09-23: caller config may only TIGHTEN
 * the defaults, never loosen them, because INV-23 says the limits live in
 * the fetcher rather than in caller discipline. The interval clamps up, the
 * caps and deadlines clamp down, and the user agent always names Northlight
 * (a caller-supplied one that does not is refused, not corrected silently,
 * so the misconfiguration is visible).
 */
export function clampConfig(overrides?: Partial<FetcherConfig>): FetcherConfig {
  const ua = overrides?.userAgent ?? defaultUserAgent();
  if (!ua.includes("Northlight")) {
    throw new Error("DISCOVER user agent must name Northlight (INV-23)");
  }
  const d = DEFAULT_FETCHER_CONFIG;
  const o = overrides ?? {};
  return {
    userAgent: ua,
    minIntervalMs: Math.max(d.minIntervalMs, o.minIntervalMs ?? d.minIntervalMs),
    pageCap: Math.min(d.pageCap, o.pageCap ?? d.pageCap),
    robotsRequestCap: Math.min(d.robotsRequestCap, o.robotsRequestCap ?? d.robotsRequestCap),
    pageByteCap: Math.min(d.pageByteCap, o.pageByteCap ?? d.pageByteCap),
    totalByteCap: Math.min(d.totalByteCap, o.totalByteCap ?? d.totalByteCap),
    requestTimeoutMs: Math.min(d.requestTimeoutMs, o.requestTimeoutMs ?? d.requestTimeoutMs),
    crawlDeadlineMs: Math.min(d.crawlDeadlineMs, o.crawlDeadlineMs ?? d.crawlDeadlineMs),
    maxRedirects: Math.min(d.maxRedirects, o.maxRedirects ?? d.maxRedirects),
  };
}

/* -------------------------------------------------------------------------- */
/* Clock                                                                       */
/* -------------------------------------------------------------------------- */

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export const realClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/* -------------------------------------------------------------------------- */
/* Transport                                                                   */
/* -------------------------------------------------------------------------- */

export interface TransportRequest {
  url: string;
  headers: Record<string, string>;
  signal: AbortSignal;
  /** The addresses the resolver check passed for this URL's host. The default transport connects to these and no others. */
  addresses?: readonly string[];
}

export interface TransportResponse {
  status: number;
  header(name: string): string | null;
  body: AsyncIterable<Uint8Array> | null;
}

/**
 * The boundary tests mock. It performs one HTTP GET and never follows a
 * redirect itself. A fake network may carry its own fake name resolution as
 * `resolver`, so a test double is one object and never falls through to DNS.
 */
export type Transport = ((request: TransportRequest) => Promise<TransportResponse>) & { readonly resolver?: Resolver };

/** A `lookup` that answers only with addresses already vetted, so the socket connects to exactly what the check saw. */
export function pinnedLookup(addresses: readonly string[]): LookupFunction {
  const entries = addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  return ((_hostname: string, options: { all?: boolean } | number | undefined, callback: (...args: unknown[]) => void) => {
    const cb = typeof options === "function" ? (options as (...args: unknown[]) => void) : callback;
    const all = typeof options === "object" && options !== null && options.all === true;
    const first = entries[0];
    if (!first) {
      cb(Object.assign(new Error("no vetted address"), { code: "ENOTFOUND" }));
      return;
    }
    if (all) cb(null, entries);
    else cb(null, first.address, first.family);
  }) as unknown as LookupFunction;
}

/**
 * One GET over Node's `http` or `https`, never following a redirect, connecting
 * only to `request.addresses` when given. TLS still verifies the certificate
 * against the hostname, because the servername is the URL's host, not the
 * address. No `Accept-Encoding` is sent, so the byte caps read the bytes the
 * server sends and nothing is decompressed past them.
 */
export const fetchTransport: Transport = async (request) => {
  const url = new URL(request.url);
  const { request: send } = url.protocol === "https:" ? await import("node:https") : await import("node:http");
  return new Promise<TransportResponse>((resolve, reject) => {
    const req = send(
      url,
      {
        method: "GET",
        headers: request.headers,
        signal: request.signal,
        ...(request.addresses ? { lookup: pinnedLookup(request.addresses) } : {}),
      },
      (res) => {
        resolve({
          status: res.statusCode ?? 0,
          header: (name) => {
            const v = res.headers[name.toLowerCase()];
            return v === undefined ? null : Array.isArray(v) ? v.join(", ") : String(v);
          },
          body: res as AsyncIterable<Uint8Array>,
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
};

/**
 * The resolver a fetcher uses: the one injected, else the one the injected
 * transport carries, else the system resolver, and that only for the default
 * transport. A bare injected transport with no resolver throws, so no test
 * reaches real DNS by omission.
 */
export function resolverFor(options: { transport?: Transport; resolver?: Resolver }): Resolver {
  if (options.resolver) return options.resolver;
  if (options.transport?.resolver) return options.transport.resolver;
  if (options.transport && options.transport !== fetchTransport) {
    throw new Error("An injected transport needs an injected resolver: DISCOVER never resolves real names in a test.");
  }
  return systemResolver;
}

/* -------------------------------------------------------------------------- */
/* The per-domain lane                                                         */
/* -------------------------------------------------------------------------- */

export interface Lease {
  /** When the previous request on this lane finished, or null if none has. */
  lastEndedAt: number | null;
  /** Release the lane. Pass the end time only if a request was actually made. */
  release(endedAt?: number): void;
}

/**
 * One request in flight per key. A FIFO chain of promises per registered
 * domain: `acquire` resolves only when every earlier holder has released.
 */
export class DomainLimiter {
  private lanes = new Map<string, { tail: Promise<void>; lastEndedAt: number | null }>();

  async acquire(key: string): Promise<Lease> {
    let lane = this.lanes.get(key);
    if (!lane) {
      lane = { tail: Promise.resolve(), lastEndedAt: null };
      this.lanes.set(key, lane);
    }
    const held = lane;
    const previous = held.tail;
    let open!: () => void;
    held.tail = new Promise<void>((resolve) => {
      open = resolve;
    });
    await previous;
    let released = false;
    return {
      lastEndedAt: held.lastEndedAt,
      release(endedAt?: number) {
        if (released) return;
        released = true;
        if (endedAt !== undefined) held.lastEndedAt = endedAt;
        open();
      },
    };
  }
}

/** The process-wide lane set. Every crawl shares it unless a test injects its own. */
export const SHARED_LIMITER = new DomainLimiter();

/* -------------------------------------------------------------------------- */
/* Results                                                                     */
/* -------------------------------------------------------------------------- */

export type BudgetReason = "page_cap" | "byte_cap" | "deadline";

export type PageFetch =
  /** `html` holds the decoded body: HTML from `get`, XML from `getSitemap`. */
  | { outcome: "fetched"; url: string; status: number; html: string; bytes: number }
  | {
      outcome: Exclude<PageOutcome, "fetched">;
      url: string;
      status?: number;
      bytes: number;
      budget?: BudgetReason;
    };

type RawResult =
  | { kind: "response"; status: number; location: string | null; contentType: string | null; body: Uint8Array; truncated: boolean }
  | { kind: "refused_type"; status: number; contentType: string | null }
  | { kind: "over_cap"; status: number; bytes: number }
  | { kind: "timeout" }
  | { kind: "network_error" }
  | { kind: "private_address" }
  | { kind: "budget"; reason: BudgetReason };

class Timeout extends Error {}

function withAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new Timeout());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Timeout());
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (v) => {
        signal.removeEventListener("abort", onAbort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener("abort", onAbort);
        reject(e);
      },
    );
  });
}

function isHtml(contentType: string | null): boolean {
  if (!contentType) return false;
  const type = contentType.split(";")[0]?.trim().toLowerCase();
  return type === "text/html" || type === "application/xhtml+xml";
}

/** A sitemap is XML. A gzipped sitemap is not read: decompression is a byte cap bypass. */
function isXml(contentType: string | null): boolean {
  if (!contentType) return false;
  const type = contentType.split(";")[0]?.trim().toLowerCase();
  return type === "application/xml" || type === "text/xml";
}

/**
 * A sitemap may be far larger than any page we would read (the protocol
 * allows 50 MB), and a small business's sitemap is a few kilobytes. One that
 * exceeds this is not read at all: a malformed or oversized sitemap is
 * silently nothing.
 */
export const SITEMAP_BYTE_CAP = 512 * 1024;

type RequestKind = "page" | "robots" | "sitemap";

/** A robots policy, a budget stop, or a host whose name resolved to a private address. */
type RobotsOutcome = RobotsPolicy | { budget: BudgetReason } | { refused: "private_address" };

function decode(body: Uint8Array, contentType: string | null): string {
  const label = /charset=["']?([\w-]+)/i.exec(contentType ?? "")?.[1] ?? "utf-8";
  try {
    return new TextDecoder(label, { fatal: false }).decode(body);
  } catch {
    return new TextDecoder("utf-8", { fatal: false }).decode(body);
  }
}

/** The path as the crawl log may hold it: no host, no query, no fragment. */
export function loggedPath(url: URL): string {
  const path = url.pathname.replace(/\s/g, "").slice(0, 200);
  return path.startsWith("/") ? path : "/";
}

/* -------------------------------------------------------------------------- */
/* The fetcher                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Live notification of what the fetcher is doing, for the operator CLI. The
 * observer receives exactly what the crawl log records, at the moment it is
 * recorded: paths, outcomes and reason codes, never a host or a query. An
 * observer that throws is ignored; watching a crawl cannot change it.
 */
export interface FetcherObserver {
  robots?(decision: RobotsDecision): void;
  page?(page: CrawlPage): void;
}

export interface FetcherOptions {
  /** The registered domain this crawl is scoped to. Nothing off it is ever requested. */
  scope: string;
  transport?: Transport;
  /** Required with an injected transport; the system resolver otherwise. */
  resolver?: Resolver;
  limiter?: DomainLimiter;
  clock?: Clock;
  config?: Partial<FetcherConfig>;
  observer?: FetcherObserver;
}

function notify<T>(fn: ((value: T) => void) | undefined, value: T): void {
  if (!fn) return;
  try {
    fn(value);
  } catch {
    // An observer is a window, not a participant.
  }
}

/** One instance per crawl. Budgets are per instance; the lane is shared. */
export class PoliteFetcher {
  readonly config: FetcherConfig;
  readonly scope: string;
  private readonly transport: Transport;
  private readonly resolver: Resolver;
  private readonly limiter: DomainLimiter;
  private readonly clock: Clock;
  private readonly observer: FetcherObserver;
  private readonly startedAt: number;
  private readonly robots = new Map<string, Promise<RobotsOutcome>>();
  private readonly robotsLog: RobotsDecision[] = [];
  private readonly pageLog: CrawlPage[] = [];
  private crawlDelayMs = 0;
  private pageRequests = 0;
  private robotsRequests = 0;
  private totalBytes = 0;
  private requestCount = 0;

  constructor(options: FetcherOptions) {
    this.config = clampConfig(options.config);
    this.scope = options.scope;
    this.transport = options.transport ?? fetchTransport;
    this.resolver = resolverFor(options);
    this.limiter = options.limiter ?? SHARED_LIMITER;
    this.clock = options.clock ?? realClock;
    this.observer = options.observer ?? {};
    this.startedAt = this.clock.now();
  }

  get requests(): number {
    return this.requestCount;
  }
  get bytes(): number {
    return this.totalBytes;
  }
  get pages(): readonly CrawlPage[] {
    return this.pageLog;
  }
  get robotsDecisions(): readonly RobotsDecision[] {
    return this.robotsLog;
  }
  elapsedMs(): number {
    return this.clock.now() - this.startedAt;
  }

  private inScope(url: URL): boolean {
    return refuseOrigin(url) === null && registeredDomain(url.hostname) === this.scope;
  }

  private record(url: URL, outcome: PageOutcome, bytes: number, ms: number, status?: number, via?: DiscoveredVia): void {
    const entry: CrawlPage = {
      path: loggedPath(url),
      outcome,
      bytes,
      ms,
      ...(status !== undefined ? { status } : {}),
      ...(via !== undefined ? { discoveredVia: via } : {}),
    };
    this.pageLog.push(entry);
    notify(this.observer.page, entry);
  }

  /**
   * One HTTP exchange inside the domain lane: wait out the interval, send,
   * read the body under the caps, release. The lane is held until the body is
   * fully read or abandoned, because a response still streaming is a request
   * still in flight.
   */
  private async exchange(url: URL, kind: RequestKind, byteCap: number): Promise<RawResult> {
    const lease = await this.limiter.acquire(registeredDomain(url.hostname));
    let requested = false;
    try {
      const now = this.clock.now();
      const interval = Math.max(this.config.minIntervalMs, this.crawlDelayMs);
      const earliest = lease.lastEndedAt === null ? now : lease.lastEndedAt + interval;
      const wait = Math.max(0, earliest - now);
      const remaining = this.config.crawlDeadlineMs - (now - this.startedAt) - wait;
      if (remaining <= 0) return { kind: "budget", reason: "deadline" };
      if (kind !== "robots" && this.pageRequests >= this.config.pageCap) return { kind: "budget", reason: "page_cap" };
      if (kind === "robots" && this.robotsRequests >= this.config.robotsRequestCap) {
        return { kind: "budget", reason: "page_cap" };
      }
      if (this.totalBytes >= this.config.totalByteCap) return { kind: "budget", reason: "byte_cap" };
      if (wait > 0) await this.clock.sleep(wait);

      // L5: resolve now, immediately before this request (and so again on
      // every redirect hop), and refuse if any address is private.
      const vetted = await vetResolvedHost(url.hostname, this.resolver);
      if (!vetted.ok) return vetted.reason === "private_address" ? { kind: "private_address" } : { kind: "network_error" };

      requested = true;
      this.requestCount += 1;
      if (kind !== "robots") this.pageRequests += 1;
      else this.robotsRequests += 1;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Math.min(this.config.requestTimeoutMs, remaining));
      try {
        const res = await withAbort(
          this.transport({
            url: url.toString(),
            headers: {
              "User-Agent": this.config.userAgent,
              Accept:
                kind === "robots"
                  ? "text/plain"
                  : kind === "sitemap"
                    ? "application/xml,text/xml"
                    : "text/html,application/xhtml+xml",
            },
            signal: controller.signal,
            addresses: vetted.addresses,
          }),
          controller.signal,
        );
        const contentType = res.header("content-type");
        const location = res.header("location");
        const isRedirect = res.status >= 300 && res.status < 400;
        const empty = { kind: "response" as const, status: res.status, location, contentType, body: new Uint8Array(), truncated: false };
        // A body we will not read is released rather than left streaming.
        const discard = () => {
          const it = res.body?.[Symbol.asyncIterator]();
          void Promise.resolve(it?.return?.()).catch(() => undefined);
        };
        if (isRedirect || res.status >= 400) {
          discard();
          return empty;
        }
        if ((kind === "page" && !isHtml(contentType)) || (kind === "sitemap" && !isXml(contentType))) {
          discard();
          return { kind: "refused_type", status: res.status, contentType };
        }
        const cap = Math.min(byteCap, this.config.totalByteCap - this.totalBytes);
        const declared = Number(res.header("content-length") ?? "NaN");
        if (kind !== "robots" && Number.isFinite(declared) && declared > cap) {
          discard();
          if (declared <= byteCap) return { kind: "budget", reason: "byte_cap" };
          return { kind: "over_cap", status: res.status, bytes: 0 };
        }
        if (!res.body) return empty;

        const chunks: Uint8Array[] = [];
        let size = 0;
        let truncated = false;
        const iterator = res.body[Symbol.asyncIterator]();
        try {
          for (;;) {
            const next = await withAbort(iterator.next(), controller.signal);
            if (next.done) break;
            size += next.value.byteLength;
            if (size > cap) {
              truncated = true;
              const keep = next.value.byteLength - (size - cap);
              if (keep > 0) chunks.push(next.value.subarray(0, keep));
              size = cap;
              break;
            }
            chunks.push(next.value);
          }
        } finally {
          if (truncated) await withAbort(Promise.resolve(iterator.return?.()), controller.signal).catch(() => undefined);
        }
        this.totalBytes += size;
        if (truncated && kind !== "robots") {
          const reason: BudgetReason | null = cap < byteCap ? "byte_cap" : null;
          if (reason) return { kind: "budget", reason };
          return { kind: "over_cap", status: res.status, bytes: size };
        }
        const body = new Uint8Array(size);
        let offset = 0;
        for (const c of chunks) {
          body.set(c, offset);
          offset += c.byteLength;
        }
        return { kind: "response", status: res.status, location, contentType, body, truncated };
      } catch (err) {
        if (err instanceof Timeout || controller.signal.aborted) return { kind: "timeout" };
        return { kind: "network_error" };
      } finally {
        clearTimeout(timer);
      }
    } finally {
      lease.release(requested ? this.clock.now() : undefined);
    }
  }

  /**
   * The robots policy for an origin, fetched on first use. RFC 9309 2.3.1: a
   * 4xx means no rules and everything is allowed; a 5xx, a timeout, a network
   * failure, or a redirect off the registered domain means the site is
   * unreachable and nothing is allowed. Returns null only when a crawl budget
   * ran out before the answer arrived, which the caller treats as a stop.
   */
  private robotsFor(origin: URL): Promise<RobotsOutcome> {
    // The promise is cached, not the policy, so concurrent callers share one
    // robots.txt request instead of each sending their own.
    const key = origin.origin;
    const cached = this.robots.get(key);
    if (cached) return cached;
    const pending = this.loadRobots(origin).then((result) => {
      if ("budget" in result) this.robots.delete(key);
      return result;
    });
    this.robots.set(key, pending);
    return pending;
  }

  private async loadRobots(origin: URL): Promise<RobotsOutcome> {
    let url = new URL("/robots.txt", origin);
    let policy: RobotsPolicy = DISALLOW_ALL;
    let decision: RobotsDecision = { hostLabel: hostLabel(origin.hostname), state: "unreachable_disallow_all" };
    for (let hop = 0; hop <= this.config.maxRedirects; hop += 1) {
      const raw = await this.exchange(url, "robots", ROBOTS_MAX_BYTES);
      if (raw.kind === "budget") return { budget: raw.reason };
      if (raw.kind === "private_address") {
        this.robotsLog.push(decision);
        notify(this.observer.robots, decision);
        return { refused: "private_address" };
      }
      if (raw.kind !== "response") break;
      decision = { ...decision, status: raw.status };
      if (raw.status >= 300 && raw.status < 400) {
        if (!raw.location) break;
        const next = new URL(raw.location, url);
        if (!this.inScope(next)) break;
        url = next;
        continue;
      }
      if (raw.status >= 200 && raw.status < 300) {
        policy = parseRobots(decode(raw.body, raw.contentType));
        decision = { ...decision, state: "parsed" };
        if (policy.crawlDelaySeconds !== undefined) {
          decision = { ...decision, crawlDelaySeconds: policy.crawlDelaySeconds };
          this.crawlDelayMs = Math.max(this.crawlDelayMs, policy.crawlDelaySeconds * 1000);
        }
      } else if (raw.status >= 400 && raw.status < 500) {
        policy = ALLOW_ALL;
        decision = { ...decision, state: "unavailable_allow_all" };
      }
      break;
    }
    this.robotsLog.push(decision);
    notify(this.observer.robots, decision);
    return policy;
  }

  /**
   * The `Sitemap:` lines of the robots.txt governing `target`'s origin, as
   * absolute URLs on this crawl's registered domain. Loads robots.txt if it
   * has not been read yet, which is a robots request and nothing else. An
   * off-domain or unparseable line is dropped, never followed.
   */
  async declaredSitemaps(target: string): Promise<string[]> {
    const origin = new URL(target);
    if (!this.inScope(origin)) return [];
    const policy = await this.robotsFor(origin);
    if ("budget" in policy || "refused" in policy) return [];
    const out: string[] = [];
    for (const line of policy.sitemaps ?? []) {
      let u: URL;
      try {
        u = new URL(line, origin);
      } catch {
        continue;
      }
      if ((u.protocol === "http:" || u.protocol === "https:") && this.inScope(u)) {
        u.hash = "";
        out.push(u.toString());
      }
    }
    return out;
  }

  /**
   * Fetch one HTML page. Every request this makes is scoped, robots checked,
   * laned, spaced, capped and timed. Every attempt is logged by path, tagged
   * with how the caller found it.
   */
  get(target: string, via?: DiscoveredVia): Promise<PageFetch> {
    return this.fetchDocument(target, "page", via);
  }

  /**
   * Fetch one sitemap document under exactly the rules a page gets: scoped,
   * robots checked (a sitemap path is a path like any other), laned, spaced,
   * counted against the page cap, timed, and capped at `SITEMAP_BYTE_CAP`.
   * XML content types only. Logged as `sitemap_file`.
   */
  getSitemap(target: string): Promise<PageFetch> {
    return this.fetchDocument(target, "sitemap", "sitemap_file");
  }

  private async fetchDocument(target: string, kind: "page" | "sitemap", via: DiscoveredVia | undefined): Promise<PageFetch> {
    let url = new URL(target);
    url.hash = "";
    const began = this.clock.now();
    const byteCap = kind === "sitemap" ? Math.min(SITEMAP_BYTE_CAP, this.config.pageByteCap) : this.config.pageByteCap;
    const done = (outcome: Exclude<PageOutcome, "fetched">, extra: { status?: number; bytes?: number; budget?: BudgetReason } = {}): PageFetch => {
      this.record(url, outcome, extra.bytes ?? 0, this.clock.now() - began, extra.status, via);
      return { outcome, url: url.toString(), bytes: extra.bytes ?? 0, status: extra.status, budget: extra.budget };
    };

    if (!this.inScope(url)) return done("redirect_offsite");

    for (let hop = 0; hop <= this.config.maxRedirects; hop += 1) {
      const policy = await this.robotsFor(url);
      if ("budget" in policy) return done("budget_exhausted", { budget: policy.budget });
      if ("refused" in policy) return done("private_address");
      if (!policy.isAllowed(url.pathname + url.search)) return done("robots_disallowed");

      const raw = await this.exchange(url, kind, byteCap);
      switch (raw.kind) {
        case "budget":
          return done("budget_exhausted", { budget: raw.reason });
        case "timeout":
          return done("timeout");
        case "network_error":
          return done("network_error");
        case "private_address":
          return done("private_address");
        case "refused_type":
          return done("skipped_content_type", { status: raw.status });
        case "over_cap":
          return done("over_byte_cap", { status: raw.status, bytes: raw.bytes });
        case "response": {
          if (raw.status >= 300 && raw.status < 400) {
            if (!raw.location) return done("http_error", { status: raw.status });
            const next = new URL(raw.location, url);
            next.hash = "";
            if (!this.inScope(next)) return done("redirect_offsite", { status: raw.status });
            this.record(url, "redirected", 0, this.clock.now() - began, raw.status, via);
            url = next;
            continue;
          }
          if (raw.status >= 400 || raw.status < 200) return done("http_error", { status: raw.status });
          const html = decode(raw.body, raw.contentType);
          this.record(url, "fetched", raw.body.byteLength, this.clock.now() - began, raw.status, via);
          return { outcome: "fetched", url: url.toString(), status: raw.status, html, bytes: raw.body.byteLength };
        }
      }
    }
    return done("too_many_redirects");
  }
}

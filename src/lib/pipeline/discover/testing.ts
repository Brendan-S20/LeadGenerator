import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Clock, Transport, TransportRequest, TransportResponse } from "./fetcher";
import type { Resolver } from "./domain";

/**
 * Test doubles for DISCOVER. The boundary is the transport: every test hands
 * `discover` or `PoliteFetcher` one of these, and nothing reaches a network.
 */

export const FIXTURE_SITES = join(__dirname, "__fixtures__");

export interface FakeClock extends Clock {
  advance(ms: number): void;
}

/** Time moves only when someone sleeps or advances it. Sleeping yields once so other work interleaves. */
export function fakeClock(start = Date.UTC(2026, 8, 23, 14, 0, 0)): FakeClock {
  let t = start;
  return {
    now: () => t,
    sleep: async (ms: number) => {
      t += ms;
      await new Promise((resolve) => setImmediate(resolve));
    },
    advance(ms: number) {
      t += ms;
    },
  };
}

export interface Served {
  status?: number;
  headers?: Record<string, string>;
  body?: string | Uint8Array | AsyncIterable<Uint8Array> | null;
}

export type Route = Served | ((request: TransportRequest) => Served | Promise<Served>);

export interface RecordedRequest {
  url: string;
  path: string;
  host: string;
  userAgent: string;
}

async function* once(bytes: Uint8Array): AsyncIterable<Uint8Array> {
  yield bytes;
}

function toResponse(served: Served): TransportResponse {
  const headers = new Map<string, string>();
  for (const [k, v] of Object.entries(served.headers ?? {})) headers.set(k.toLowerCase(), v);
  const body = served.body;
  let iterable: AsyncIterable<Uint8Array> | null = null;
  if (typeof body === "string") iterable = once(new TextEncoder().encode(body));
  else if (body instanceof Uint8Array) iterable = once(body);
  else if (body) iterable = body;
  return { status: served.status ?? 200, header: (name) => headers.get(name.toLowerCase()) ?? null, body: iterable };
}

/**
 * A resolver that never touches DNS. Every name answers with one public
 * address, unless `overrides` names it; the transport ignores addresses, so
 * this only decides what the L5 check sees.
 */
export function fakeResolver(overrides: Record<string, readonly string[]> = {}): Resolver {
  return async (hostname) => overrides[hostname] ?? ["93.184.215.14"];
}

/** The resolver every fixture crawl uses: all names public, no DNS. */
export const publicResolver: Resolver = fakeResolver();

/**
 * A transport over a map of absolute URLs to responses. Unmapped URLs are a
 * 404. Records every request so a test can prove what was and was not asked
 * for, and tracks how many requests are in flight at once per host group.
 */
export function mapTransport(routes: Record<string, Route>, options: { latencyMs?: number } = {}) {
  const requests: RecordedRequest[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const transport: Transport = Object.assign(async (request: TransportRequest) => {
    const u = new URL(request.url);
    requests.push({ url: request.url, path: u.pathname + u.search, host: u.host, userAgent: request.headers["User-Agent"] ?? "" });
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      if (options.latencyMs) await new Promise((resolve) => setTimeout(resolve, options.latencyMs));
      const route = routes[request.url];
      const served: Served = route === undefined ? { status: 404, headers: { "content-type": "text/html" }, body: "not found" } : typeof route === "function" ? await route(request) : route;
      return toResponse(served);
    } finally {
      inFlight -= 1;
    }
  }, { resolver: publicResolver });
  return {
    transport,
    resolver: publicResolver,
    requests,
    get maxInFlight() {
      return maxInFlight;
    },
    paths: () => requests.map((r) => r.path),
  };
}

function fileFor(dir: string, pathname: string): string | null {
  const clean = pathname.replace(/\/+$/, "");
  const candidates =
    clean === "" ? ["index.html"] : [clean.slice(1), `${clean.slice(1)}.html`, `${clean.slice(1)}/index.html`];
  for (const c of candidates) {
    const full = join(dir, c);
    if (existsSync(full) && statSync(full).isFile()) return full;
  }
  return null;
}

/**
 * Serves a fixture directory as a website on `https://<host>`. Plain HTTP on
 * the same host redirects to HTTPS. Overrides win over files.
 */
export function siteTransport(site: string, host: string, overrides: Record<string, Route> = {}, options: { latencyMs?: number } = {}) {
  const dir = join(FIXTURE_SITES, site);
  const routes = new Proxy(overrides, {
    get(target, key: string) {
      if (key in target) return target[key];
      let u: URL;
      try {
        u = new URL(key);
      } catch {
        return undefined;
      }
      if (u.host !== host) return undefined;
      if (u.protocol === "http:") {
        return { status: 301, headers: { location: `https://${host}${u.pathname}${u.search}` } } satisfies Served;
      }
      const file = fileFor(dir, u.pathname);
      if (!file) return undefined;
      const type = file.endsWith(".txt")
        ? "text/plain"
        : file.endsWith(".xml")
          ? "application/xml; charset=utf-8"
          : "text/html; charset=utf-8";
      return { status: 200, headers: { "content-type": type }, body: readFileSync(file) } satisfies Served;
    },
  });
  return mapTransport(routes, options);
}

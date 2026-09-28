import { describe, expect, it } from "vitest";
import { DomainLimiter, PoliteFetcher, type FetcherConfig } from "./fetcher";
import { fakeClock, mapTransport, type Route } from "./testing";

/**
 * INV-23's enforcement paragraph: robots.txt compliance and rate limiting live
 * in the fetcher itself, not in caller discipline. Every test here drives the
 * fetcher directly, the way a careless caller would, and shows the fetcher
 * refusing on its own.
 */

const HOST = "https://acme-roofing.test";
const HTML = { "content-type": "text/html; charset=utf-8" };
const ROBOTS_OPEN: Route = { headers: { "content-type": "text/plain" }, body: "User-agent: *\nDisallow:\n" };

function page(body = "<html><body>ok</body></html>"): Route {
  return { headers: HTML, body };
}

function make(routes: Record<string, Route>, config: Partial<FetcherConfig> = {}, extra: { latencyMs?: number; limiter?: DomainLimiter } = {}) {
  const t = mapTransport(routes, { latencyMs: extra.latencyMs });
  const clock = fakeClock();
  const limiter = extra.limiter ?? new DomainLimiter();
  const fetcher = new PoliteFetcher({ scope: "acme-roofing.test", transport: t.transport, resolver: t.resolver, clock, limiter, config });
  return { t, clock, limiter, fetcher };
}

describe("robots.txt is honored inside the fetcher", () => {
  it("fetches robots.txt before the first page, once per origin", async () => {
    const { t, fetcher } = make({ [`${HOST}/robots.txt`]: ROBOTS_OPEN, [`${HOST}/`]: page(), [`${HOST}/about`]: page() });
    await fetcher.get(`${HOST}/`);
    await fetcher.get(`${HOST}/about`);
    expect(t.paths()).toEqual(["/robots.txt", "/", "/about"]);
  });

  it("a disallowed path is never requested, however the caller asks", async () => {
    const { t, fetcher } = make({
      [`${HOST}/robots.txt`]: { headers: { "content-type": "text/plain" }, body: "User-agent: *\nDisallow: /private\n" },
      [`${HOST}/private/estimate`]: page(),
    });
    const out = await fetcher.get(`${HOST}/private/estimate`);
    expect(out.outcome).toBe("robots_disallowed");
    expect(t.paths()).toEqual(["/robots.txt"]);
  });

  it("a redirect into a disallowed path is not followed", async () => {
    const { t, fetcher } = make({
      [`${HOST}/robots.txt`]: { headers: { "content-type": "text/plain" }, body: "User-agent: *\nDisallow: /private\n" },
      [`${HOST}/old`]: { status: 301, headers: { location: "/private/new" } },
      [`${HOST}/private/new`]: page(),
    });
    const out = await fetcher.get(`${HOST}/old`);
    expect(out.outcome).toBe("robots_disallowed");
    expect(t.paths()).toEqual(["/robots.txt", "/old"]);
  });

  it("a 5xx on robots.txt means disallow everything", async () => {
    const { t, fetcher } = make({ [`${HOST}/robots.txt`]: { status: 503 }, [`${HOST}/`]: page() });
    expect((await fetcher.get(`${HOST}/`)).outcome).toBe("robots_disallowed");
    expect(t.paths()).toEqual(["/robots.txt"]);
    expect(fetcher.robotsDecisions[0]).toMatchObject({ state: "unreachable_disallow_all", status: 503 });
  });

  it("a network failure on robots.txt means disallow everything", async () => {
    const { t, fetcher } = make({
      [`${HOST}/robots.txt`]: () => {
        throw new Error("ECONNRESET");
      },
      [`${HOST}/`]: page(),
    });
    expect((await fetcher.get(`${HOST}/`)).outcome).toBe("robots_disallowed");
    expect(t.paths()).toEqual(["/robots.txt"]);
  });

  it("a 404 on robots.txt means no rules, per RFC 9309", async () => {
    const { fetcher } = make({ [`${HOST}/`]: page() });
    expect((await fetcher.get(`${HOST}/`)).outcome).toBe("fetched");
    expect(fetcher.robotsDecisions[0]).toMatchObject({ state: "unavailable_allow_all", status: 404 });
  });

  it("identifies itself with a user agent naming Northlight on every request", async () => {
    const { t, fetcher } = make({ [`${HOST}/robots.txt`]: ROBOTS_OPEN, [`${HOST}/`]: page() });
    await fetcher.get(`${HOST}/`);
    expect(t.requests.length).toBe(2);
    for (const r of t.requests) expect(r.userAgent).toMatch(/^Northlight-Discover\/\S+ \(.*The North.*\)$/);
  });
});

describe("rate limits are enforced in the fetcher", () => {
  it("serializes same-domain requests from concurrent callers: never more than one in flight", async () => {
    const routes: Record<string, Route> = { [`${HOST}/robots.txt`]: ROBOTS_OPEN };
    for (const p of ["a", "b", "c", "d", "e"]) routes[`${HOST}/${p}`] = page();
    const { t, fetcher } = make(routes, {}, { latencyMs: 5 });
    await Promise.all(["a", "b", "c", "d", "e"].map((p) => fetcher.get(`${HOST}/${p}`)));
    expect(t.requests.length).toBe(6);
    expect(t.maxInFlight).toBe(1);
  });

  it("two separate crawls of one site share the lane, and www shares it with the apex", async () => {
    const limiter = new DomainLimiter();
    const routes: Record<string, Route> = {
      [`${HOST}/robots.txt`]: ROBOTS_OPEN,
      ["https://www.acme-roofing.test/robots.txt"]: ROBOTS_OPEN,
    };
    for (const p of ["a", "b", "c"]) {
      routes[`${HOST}/${p}`] = page();
      routes[`https://www.acme-roofing.test/${p}`] = page();
    }
    const t = mapTransport(routes, { latencyMs: 5 });
    const clock = fakeClock();
    const one = new PoliteFetcher({ scope: "acme-roofing.test", transport: t.transport, resolver: t.resolver, clock, limiter });
    const two = new PoliteFetcher({ scope: "acme-roofing.test", transport: t.transport, resolver: t.resolver, clock, limiter });
    await Promise.all([
      ...["a", "b", "c"].map((p) => one.get(`${HOST}/${p}`)),
      ...["a", "b", "c"].map((p) => two.get(`https://www.acme-roofing.test/${p}`)),
    ]);
    expect(t.maxInFlight).toBe(1);
  });

  it("waits the minimum interval between the end of one response and the next request", async () => {
    const starts: number[] = [];
    const routes: Record<string, Route> = { [`${HOST}/robots.txt`]: ROBOTS_OPEN };
    const { clock, fetcher, t } = make(routes, { minIntervalMs: 2_000 });
    for (const p of ["a", "b", "c"]) {
      routes[`${HOST}/${p}`] = () => {
        starts.push(clock.now());
        return { headers: HTML, body: "<p>ok</p>" };
      };
    }
    await Promise.all(["a", "b", "c"].map((p) => fetcher.get(`${HOST}/${p}`)));
    expect(t.requests.length).toBe(4);
    expect(starts.length).toBe(3);
    for (let i = 1; i < starts.length; i += 1) {
      expect((starts[i] ?? 0) - (starts[i - 1] ?? 0)).toBeGreaterThanOrEqual(2_000);
    }
  });

  it("honors a crawl-delay longer than its own interval", async () => {
    const starts: number[] = [];
    const routes: Record<string, Route> = {
      [`${HOST}/robots.txt`]: { headers: { "content-type": "text/plain" }, body: "User-agent: *\nCrawl-delay: 9\n" },
    };
    const { clock, fetcher } = make(routes, { minIntervalMs: 2_000 });
    for (const p of ["a", "b"]) {
      routes[`${HOST}/${p}`] = () => {
        starts.push(clock.now());
        return { headers: HTML, body: "<p>ok</p>" };
      };
    }
    await fetcher.get(`${HOST}/a`);
    await fetcher.get(`${HOST}/b`);
    expect((starts[1] ?? 0) - (starts[0] ?? 0)).toBeGreaterThanOrEqual(9_000);
  });

  it("the default interval is at least two seconds", () => {
    const { fetcher } = make({});
    expect(fetcher.config.minIntervalMs).toBeGreaterThanOrEqual(2_000);
    expect(fetcher.config.pageCap).toBeLessThanOrEqual(12);
  });
});

describe("caps hold against a hostile or broken site", () => {
  it("stops at the page cap, and the transport never sees the request past it", async () => {
    const routes: Record<string, Route> = { [`${HOST}/robots.txt`]: ROBOTS_OPEN };
    for (const p of ["a", "b", "c", "d", "e"]) routes[`${HOST}/${p}`] = page();
    const { t, fetcher } = make(routes, { pageCap: 3 });
    const outcomes = [];
    for (const p of ["a", "b", "c", "d", "e"]) outcomes.push(await fetcher.get(`${HOST}/${p}`));
    expect(outcomes.map((o) => o.outcome)).toEqual(["fetched", "fetched", "fetched", "budget_exhausted", "budget_exhausted"]);
    expect(outcomes[3]).toMatchObject({ budget: "page_cap" });
    expect(t.paths()).toEqual(["/robots.txt", "/a", "/b", "/c"]);
  });

  it("refuses a page whose declared length exceeds the byte cap without reading its body", async () => {
    let bodyRead = false;
    async function* body() {
      bodyRead = true;
      yield new Uint8Array(10);
    }
    const { fetcher } = make(
      {
        [`${HOST}/robots.txt`]: ROBOTS_OPEN,
        [`${HOST}/big`]: { headers: { ...HTML, "content-length": String(5 * 1024 * 1024) }, body: body() },
      },
      { pageByteCap: 1024 * 1024 },
    );
    const out = await fetcher.get(`${HOST}/big`);
    expect(out.outcome).toBe("over_byte_cap");
    expect(bodyRead).toBe(false);
  });

  it("stops reading an undeclared endless body at the cap and closes the stream", async () => {
    let chunksServed = 0;
    let closed = false;
    async function* endless() {
      try {
        for (;;) {
          chunksServed += 1;
          yield new Uint8Array(4096);
        }
      } finally {
        closed = true;
      }
    }
    const { fetcher } = make(
      { [`${HOST}/robots.txt`]: ROBOTS_OPEN, [`${HOST}/stream`]: { headers: HTML, body: endless() } },
      { pageByteCap: 64 * 1024 },
    );
    const out = await fetcher.get(`${HOST}/stream`);
    expect(out.outcome).toBe("over_byte_cap");
    expect(chunksServed).toBeLessThanOrEqual(17);
    expect(closed).toBe(true);
    expect(fetcher.bytes).toBeLessThanOrEqual(64 * 1024 + 100);
  });

  it("stops the crawl at the total byte cap", async () => {
    const big = "<p>" + "x".repeat(30 * 1024) + "</p>";
    const routes: Record<string, Route> = { [`${HOST}/robots.txt`]: ROBOTS_OPEN };
    for (const p of ["a", "b", "c", "d"]) routes[`${HOST}/${p}`] = page(big);
    const { fetcher } = make(routes, { totalByteCap: 80 * 1024 });
    const outcomes = [];
    for (const p of ["a", "b", "c", "d"]) outcomes.push(await fetcher.get(`${HOST}/${p}`));
    expect(outcomes.map((o) => o.outcome)).toEqual(["fetched", "fetched", "budget_exhausted", "budget_exhausted"]);
    expect(outcomes[2]).toMatchObject({ budget: "byte_cap" });
    expect(fetcher.bytes).toBeLessThanOrEqual(80 * 1024);
  });

  it("times out a server that never answers", async () => {
    const { fetcher } = make(
      { [`${HOST}/robots.txt`]: ROBOTS_OPEN, [`${HOST}/hang`]: () => new Promise<never>(() => undefined) },
      { requestTimeoutMs: 30 },
    );
    expect((await fetcher.get(`${HOST}/hang`)).outcome).toBe("timeout");
  });

  it("times out a body that stalls after the first chunk", async () => {
    async function* stall() {
      yield new TextEncoder().encode("<html><body>");
      await new Promise<never>(() => undefined);
    }
    const { fetcher } = make(
      { [`${HOST}/robots.txt`]: ROBOTS_OPEN, [`${HOST}/slow`]: { headers: HTML, body: stall() } },
      { requestTimeoutMs: 30 },
    );
    expect((await fetcher.get(`${HOST}/slow`)).outcome).toBe("timeout");
  });

  it("stops at the crawl deadline, counting the waits the interval imposes", async () => {
    const routes: Record<string, Route> = { [`${HOST}/robots.txt`]: ROBOTS_OPEN };
    for (const p of ["a", "b", "c", "d"]) routes[`${HOST}/${p}`] = page();
    const { t, fetcher } = make(routes, { minIntervalMs: 2_000, crawlDeadlineMs: 5_000 });
    const outcomes = [];
    for (const p of ["a", "b", "c", "d"]) outcomes.push((await fetcher.get(`${HOST}/${p}`)).outcome);
    expect(outcomes).toEqual(["fetched", "fetched", "budget_exhausted", "budget_exhausted"]);
    expect(t.requests.length).toBe(3);
  });
});

describe("HTML only, and only the business's own site", () => {
  it("skips a non-HTML response by content type, and one with no content type", async () => {
    const { fetcher } = make({
      [`${HOST}/robots.txt`]: ROBOTS_OPEN,
      [`${HOST}/logo.png`]: { headers: { "content-type": "image/png" }, body: new Uint8Array(20) },
      [`${HOST}/feed`]: { headers: { "content-type": "application/json" }, body: "{}" },
      [`${HOST}/mystery`]: { body: "<p>no type</p>" },
    });
    expect((await fetcher.get(`${HOST}/logo.png`)).outcome).toBe("skipped_content_type");
    expect((await fetcher.get(`${HOST}/feed`)).outcome).toBe("skipped_content_type");
    expect((await fetcher.get(`${HOST}/mystery`)).outcome).toBe("skipped_content_type");
  });

  it("does not follow a redirect off the registered domain", async () => {
    const { t, fetcher } = make({
      [`${HOST}/robots.txt`]: ROBOTS_OPEN,
      [`${HOST}/`]: { status: 302, headers: { location: "https://some-builder-platform.test/acme" } },
    });
    expect((await fetcher.get(`${HOST}/`)).outcome).toBe("redirect_offsite");
    expect(t.requests.every((r) => r.host === "acme-roofing.test")).toBe(true);
  });

  it("refuses a URL outside its scope without a request", async () => {
    const { t, fetcher } = make({});
    expect((await fetcher.get("https://elsewhere.test/")).outcome).toBe("redirect_offsite");
    expect(t.requests.length).toBe(0);
  });

  it("follows apex to www, fetching the www robots.txt before the www page", async () => {
    const { t, fetcher } = make({
      [`${HOST}/robots.txt`]: ROBOTS_OPEN,
      [`${HOST}/`]: { status: 301, headers: { location: "https://www.acme-roofing.test/" } },
      ["https://www.acme-roofing.test/robots.txt"]: ROBOTS_OPEN,
      ["https://www.acme-roofing.test/"]: page(),
    });
    const out = await fetcher.get(`${HOST}/`);
    expect(out.outcome).toBe("fetched");
    expect(t.requests.map((r) => `${r.host}${r.path}`)).toEqual([
      "acme-roofing.test/robots.txt",
      "acme-roofing.test/",
      "www.acme-roofing.test/robots.txt",
      "www.acme-roofing.test/",
    ]);
    expect(fetcher.robotsDecisions.map((d) => d.hostLabel)).toEqual(["apex", "www"]);
  });

  it("gives up after too many redirects", async () => {
    const routes: Record<string, Route> = { [`${HOST}/robots.txt`]: ROBOTS_OPEN };
    for (let i = 0; i < 10; i += 1) routes[`${HOST}/r${i}`] = { status: 302, headers: { location: `/r${i + 1}` } };
    const { fetcher } = make(routes, { maxRedirects: 3 });
    expect((await fetcher.get(`${HOST}/r0`)).outcome).toBe("too_many_redirects");
  });

  it("logs paths only: no host, no query string", async () => {
    const { fetcher } = make({ [`${HOST}/robots.txt`]: ROBOTS_OPEN, [`${HOST}/a?utm_source=lead&id=9`]: page() });
    await fetcher.get(`${HOST}/a?utm_source=lead&id=9`);
    expect(fetcher.pages.map((p) => p.path)).toEqual(["/a"]);
    expect(JSON.stringify(fetcher.pages)).not.toContain("acme-roofing");
    expect(JSON.stringify(fetcher.pages)).not.toContain("utm_source");
  });
});

describe("sitemaps go through the same fetcher, under the same rules", () => {
  const XML = { "content-type": "application/xml" };
  const urlset = "<urlset><url><loc>https://acme-roofing.test/about</loc></url></urlset>";

  it("fetches XML only, and logs the request as a sitemap file", async () => {
    const { fetcher } = make({
      [`${HOST}/robots.txt`]: ROBOTS_OPEN,
      [`${HOST}/sitemap.xml`]: { headers: XML, body: urlset },
      [`${HOST}/sitemap-html.xml`]: page(urlset),
      [`${HOST}/sitemap.xml.gz`]: { headers: { "content-type": "application/gzip" }, body: "x" },
    });
    const ok = await fetcher.getSitemap(`${HOST}/sitemap.xml`);
    expect(ok.outcome).toBe("fetched");
    expect(ok.outcome === "fetched" ? ok.html : "").toContain("<urlset>");
    expect((await fetcher.getSitemap(`${HOST}/sitemap-html.xml`)).outcome).toBe("skipped_content_type");
    expect((await fetcher.getSitemap(`${HOST}/sitemap.xml.gz`)).outcome).toBe("skipped_content_type");
    expect(fetcher.pages.map((p) => p.discoveredVia)).toEqual(["sitemap_file", "sitemap_file", "sitemap_file"]);
  });

  it("robots governs a sitemap path like any path", async () => {
    const { t, fetcher } = make({
      [`${HOST}/robots.txt`]: { headers: { "content-type": "text/plain" }, body: "User-agent: *\nDisallow: /sitemap\n" },
      [`${HOST}/sitemap.xml`]: { headers: XML, body: urlset },
    });
    expect((await fetcher.getSitemap(`${HOST}/sitemap.xml`)).outcome).toBe("robots_disallowed");
    expect(t.paths()).toEqual(["/robots.txt"]);
  });

  it("a sitemap request spends the page cap", async () => {
    const { t, fetcher } = make(
      { [`${HOST}/robots.txt`]: ROBOTS_OPEN, [`${HOST}/sitemap.xml`]: { headers: XML, body: urlset }, [`${HOST}/`]: page(), [`${HOST}/a`]: page() },
      { pageCap: 2 },
    );
    await fetcher.getSitemap(`${HOST}/sitemap.xml`);
    await fetcher.get(`${HOST}/`);
    const third = await fetcher.get(`${HOST}/a`);
    expect(third).toMatchObject({ outcome: "budget_exhausted", budget: "page_cap" });
    expect(t.paths()).toEqual(["/robots.txt", "/sitemap.xml", "/"]);
  });

  it("a sitemap is refused once pages have spent the cap", async () => {
    const { t, fetcher } = make(
      { [`${HOST}/robots.txt`]: ROBOTS_OPEN, [`${HOST}/sitemap.xml`]: { headers: XML, body: urlset }, [`${HOST}/`]: page() },
      { pageCap: 1 },
    );
    await fetcher.get(`${HOST}/`);
    expect(await fetcher.getSitemap(`${HOST}/sitemap.xml`)).toMatchObject({ outcome: "budget_exhausted", budget: "page_cap" });
    expect(t.paths()).toEqual(["/robots.txt", "/"]);
  });

  it("refuses a sitemap larger than its own cap without parsing it", async () => {
    const { fetcher } = make({
      [`${HOST}/robots.txt`]: ROBOTS_OPEN,
      [`${HOST}/sitemap.xml`]: { headers: { ...XML, "content-length": String(600 * 1024) }, body: urlset },
    });
    expect((await fetcher.getSitemap(`${HOST}/sitemap.xml`)).outcome).toBe("over_byte_cap");
  });

  it("offers robots-declared sitemaps on the crawl's own domain only", async () => {
    const { t, fetcher } = make({
      [`${HOST}/robots.txt`]: {
        headers: { "content-type": "text/plain" },
        body: "Sitemap: https://cdn.elsewhere.test/sitemap.xml\nUser-agent: *\nDisallow:\nSitemap: /relative-sitemap.xml\nSitemap: https://www.acme-roofing.test/sitemap_index.xml#x\n",
      },
    });
    expect(await fetcher.declaredSitemaps(`${HOST}/`)).toEqual([
      "https://acme-roofing.test/relative-sitemap.xml",
      "https://www.acme-roofing.test/sitemap_index.xml",
    ]);
    expect(t.paths()).toEqual(["/robots.txt"]);
  });
});

describe("the observer sees what the log records, and cannot change it", () => {
  it("reports robots decisions and pages as they happen, and a throwing observer is ignored", async () => {
    const t = mapTransport({ [`${HOST}/robots.txt`]: ROBOTS_OPEN, [`${HOST}/`]: page() });
    const seen: string[] = [];
    const fetcher = new PoliteFetcher({
      scope: "acme-roofing.test",
      transport: t.transport, resolver: t.resolver,
      clock: fakeClock(),
      limiter: new DomainLimiter(),
      observer: {
        robots: (d) => {
          seen.push(`robots ${d.state}`);
          throw new Error("observer broke");
        },
        page: (p) => seen.push(`page ${p.path} ${p.discoveredVia} ${p.outcome}`),
      },
    });
    const out = await fetcher.get(`${HOST}/`, "home");
    expect(out.outcome).toBe("fetched");
    expect(seen).toEqual(["robots parsed", "page / home fetched"]);
  });
});

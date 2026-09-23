import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { carriesSuperlative, DiscoverResult, type FactCandidate, type FactField } from "@/lib/schemas/discover";
import { CrawlRefusedError, discover, MapsContentInCrawlError } from "./discover";
import { DomainLimiter } from "./fetcher";
import { fakeClock, mapTransport, siteTransport, type Route } from "./testing";

/**
 * DISCOVER end to end over vendored fixture sites. Zero network: every request
 * goes to an in-memory transport serving `__fixtures__/`.
 */

function run(site: string, host: string, extra: { config?: Record<string, number>; overrides?: Record<string, Route>; origin?: string } = {}) {
  const served = siteTransport(site, host, extra.overrides);
  const clock = fakeClock();
  const promise = discover(extra.origin ?? `https://${host}/`, {
    transport: served.transport,
    clock,
    limiter: new DomainLimiter(),
    config: extra.config,
  });
  return { served, clock, promise };
}

function values(result: DiscoverResult, field: FactField): unknown[] {
  return result.candidates.filter((c) => c.field === field).map((c) => c.value);
}

function stringValues(result: DiscoverResult): string[] {
  return result.candidates.flatMap((c: FactCandidate) => (typeof c.value === "string" ? [c.value] : []));
}

describe("a typical trades site with JSON-LD", () => {
  it("extracts atomic facts with per-field provenance", async () => {
    const { promise } = run("lakeshore-roofing", "lakeshore-roofing.test");
    const result = await promise;

    expect(values(result, "displayName")).toEqual(expect.arrayContaining(["Lakeshore Roofing Co.", "Lakeshore Roofing"]));
    expect(values(result, "phone")).toEqual(["5865550142"]);
    expect(values(result, "email")).toEqual(["office@lakeshore-roofing.test"]);
    expect(values(result, "street")).toEqual(["31200 Harper Ave"]);
    expect(values(result, "city")).toEqual(["St. Clair Shores"]);
    expect(values(result, "region")).toEqual(["MI"]);
    expect(values(result, "postalCode")).toEqual(["48082"]);
    expect(values(result, "foundedYear")).toEqual([1987]);
    expect(values(result, "licenseNumbers")).toEqual(["2102198765"]);
    expect(values(result, "serviceArea")).toEqual(["St. Clair Shores", "Grosse Pointe", "Roseville", "Harrison Township"]);
    expect(values(result, "services")).toEqual(
      expect.arrayContaining(["Roof Repair", "Roof Replacement", "Gutters & Downspouts", "Ice Dam Removal"]),
    );
    expect(values(result, "services")).toHaveLength(4);
    expect(values(result, "hours")).toEqual([
      { days: ["mon", "tue", "wed", "thu", "fri"], opens: "07:00", closes: "17:00" },
      { days: ["sat"], opens: "08:00", closes: "12:00" },
    ]);

    for (const c of result.candidates) {
      expect(c.source).toBe("own_site");
      expect(c.sourceUrl.startsWith("https://lakeshore-roofing.test/")).toBe(true);
      expect(Date.parse(c.expiresAt) - Date.parse(c.crawledAt)).toBe(90 * 24 * 60 * 60 * 1000);
    }
    // Structured sources win a duplicated value.
    expect(result.candidates.find((c) => c.field === "phone")?.method).toBe("json_ld");
    // The founding year comes from the structured founding date, not a sentence.
    expect(result.candidates.find((c) => c.field === "foundedYear")?.method).toBe("json_ld");
  });

  it("never carries the JSON-LD description, slogan or award, or any page sentence", async () => {
    const result = await run("lakeshore-roofing", "lakeshore-roofing.test").promise;
    const text = JSON.stringify(result.candidates);
    for (const phrase of ["most trusted", "quality workmanship", "like our own", "Best of the East Side", "keeping east side homes dry", "go-to roofer"]) {
      expect(text, phrase).not.toContain(phrase);
    }
  });

  it("visits home, about, contact, the services hub and its children, and nothing else", async () => {
    const { served, promise } = run("lakeshore-roofing", "lakeshore-roofing.test");
    const result = await promise;
    expect(served.paths()).toEqual([
      "/robots.txt",
      "/",
      "/about/",
      "/contact",
      "/services/",
      "/services/roof-repair",
      "/services/roof-replacement",
      "/services/gutters",
      "/services/ice-dams",
    ]);
    expect(served.paths()).not.toContain("/gallery");
    expect(served.requests.every((r) => r.host === "lakeshore-roofing.test")).toBe(true);
    expect(result.log.stoppedBy).toBe("completed");
    expect(result.log.pages.every((p) => p.outcome === "fetched")).toBe(true);
  });

  it("respects the page cap", async () => {
    const { served, promise } = run("lakeshore-roofing", "lakeshore-roofing.test", { config: { pageCap: 3 } });
    const result = await promise;
    expect(served.paths().filter((p) => p !== "/robots.txt")).toHaveLength(3);
    expect(result.log.stoppedBy).toBe("page_cap");
  });

  it("returns a result that parses against the schema", async () => {
    const result = await run("lakeshore-roofing", "lakeshore-roofing.test").promise;
    expect(DiscoverResult.safeParse(result).success).toBe(true);
  });
});

describe("a site whose facts sit only in footer text", () => {
  it("finds them by conservative patterns, skipping the fax number", async () => {
    const { served, promise } = run("kowalski-plumbing", "kowalski-plumbing.test");
    const result = await promise;
    expect(values(result, "displayName")).toEqual(["Kowalski Plumbing & Heating"]);
    expect(values(result, "street")).toEqual(["18450 E 10 Mile Rd"]);
    expect(values(result, "city")).toEqual(["Roseville"]);
    expect(values(result, "region")).toEqual(["MI"]);
    expect(values(result, "postalCode")).toEqual(["48066"]);
    expect(values(result, "phone")).toEqual(["5865550177"]);
    expect(values(result, "hours")).toEqual([
      { days: ["mon", "tue", "wed", "thu", "fri"], opens: "08:00", closes: "17:00" },
      { days: ["sat"], opens: "09:00", closes: "13:00" },
    ]);
    expect(values(result, "licenseNumbers")).toEqual(["8110987"]);
    expect(values(result, "foundedYear")).toEqual([1972]);
    expect(values(result, "serviceArea")).toEqual(["Roseville", "Eastpointe", "Fraser", "Clinton Township"]);
    // No robots.txt at all: a 404 is "unavailable" and allows the crawl, per RFC 9309.
    expect(result.log.robots).toEqual([{ hostLabel: "apex", state: "unavailable_allow_all", status: 404 }]);
    // The odd `.htm` contact link is not an obvious page, so only home was visited.
    expect(served.paths()).toEqual(["/robots.txt", "/"]);
  });

  it("follows an http origin to https on the same host", async () => {
    const { served, promise } = run("kowalski-plumbing", "kowalski-plumbing.test", { origin: "http://kowalski-plumbing.test/" });
    const result = await promise;
    expect(values(result, "phone")).toEqual(["5865550177"]);
    expect(served.requests.map((r) => r.url.split("/")[0])).toContain("https:");
  });
});

describe("a hostile site", () => {
  const HOST = "hostile-roofing.test";
  const cfg = { pageByteCap: 32 * 1024 };

  it("refuses every superlative and every clause, and keeps the few real facts", async () => {
    const result = await run("hostile-roofing", HOST, { config: cfg }).promise;
    for (const v of stringValues(result)) {
      expect(carriesSuperlative(v), v).toBe(false);
      expect(v.length).toBeLessThanOrEqual(70);
      expect(v).not.toMatch(/[!?]/);
    }
    expect(values(result, "displayName")).toEqual([]);
    expect(values(result, "phone")).toEqual(["3135550199"]);
    expect(values(result, "email")).toEqual(["leads@hostile-roofing.test"]);
    expect(values(result, "services")).toEqual(["Emergency Tarping"]);
    expect(values(result, "serviceArea")).toEqual(["Dearborn", "Livonia"]);
    expect(values(result, "foundedYear")).toEqual([]);
    const reasons = new Set(result.log.refusals.map((r) => r.reason));
    expect(reasons).toContain("superlative");
    expect(reasons).toContain("rhetoric");
    expect(reasons).toContain("too_many_words");
  });

  it("logs refusals by reason code and never by value", async () => {
    const result = await run("hostile-roofing", HOST, { config: cfg }).promise;
    const log = JSON.stringify(result.log);
    for (const phrase of ["Most Trusted", "Best Roof Repair", "Award-Winning", "beyond", "Industry-Leading"]) {
      expect(log, phrase).not.toContain(phrase);
    }
    expect(result.log.refusals.length).toBeGreaterThan(10);
  });

  it("obeys a robots.txt group naming Northlight: the services tree is never requested", async () => {
    const { served, promise } = run("hostile-roofing", HOST, { config: cfg });
    await promise;
    expect(served.paths().some((p) => p.startsWith("/services/"))).toBe(false);
  });

  it("honors its five second crawl delay", async () => {
    const { served, clock, promise } = run("hostile-roofing", HOST, { config: cfg });
    const result = await promise;
    const fetched = served.paths().length;
    expect(fetched).toBeGreaterThanOrEqual(3);
    // robots.txt, then each page at least five seconds after the last.
    expect(result.log.durationMs).toBeGreaterThanOrEqual((fetched - 1) * 5_000);
    expect(result.log.robots[0]).toMatchObject({ state: "parsed", crawlDelaySeconds: 5 });
    expect(clock.now()).toBeGreaterThan(0);
  });

  it("refuses an About page over the byte cap, so nothing on it is extracted", async () => {
    const result = await run("hostile-roofing", HOST, { config: cfg }).promise;
    const about = result.log.pages.find((p) => p.path === "/about");
    expect(about?.outcome).toBe("over_byte_cap");
    expect(values(result, "foundedYear")).not.toContain(1990);
    expect(values(result, "licenseNumbers")).not.toContain("2101111111");
  });
});

describe("robots.txt stops the crawl", () => {
  it("Disallow: / for everyone means the only request is robots.txt", async () => {
    const t = mapTransport({
      "https://closed-shop.test/robots.txt": { headers: { "content-type": "text/plain" }, body: "User-agent: *\nDisallow: /\n" },
      "https://closed-shop.test/": { headers: { "content-type": "text/html" }, body: "<title>Closed Shop</title>" },
    });
    const result = await discover("https://closed-shop.test/", { transport: t.transport, clock: fakeClock(), limiter: new DomainLimiter() });
    expect(t.paths()).toEqual(["/robots.txt"]);
    expect(result.candidates).toEqual([]);
    expect(result.log.stoppedBy).toBe("robots_disallowed_home");
  });

  it("Disallow: / for Northlight alone stops us while everyone else is allowed", async () => {
    const t = mapTransport({
      "https://closed-shop.test/robots.txt": {
        headers: { "content-type": "text/plain" },
        body: "User-agent: *\nAllow: /\n\nUser-agent: Northlight-Discover\nDisallow: /\n",
      },
    });
    const result = await discover("https://closed-shop.test/", { transport: t.transport, clock: fakeClock(), limiter: new DomainLimiter() });
    expect(t.paths()).toEqual(["/robots.txt"]);
    expect(result.log.stoppedBy).toBe("robots_disallowed_home");
  });
});

describe("the Maps-content scanner runs on the output", () => {
  function homeWith(jsonLd: object, extraHtml = "") {
    return mapTransport({
      "https://maps-hazard.test/robots.txt": { status: 404 },
      "https://maps-hazard.test/": {
        headers: { "content-type": "text/html" },
        body: `<html><head><script type="application/ld+json">${JSON.stringify(jsonLd)}</script></head><body>${extraHtml}</body></html>`,
      },
    });
  }
  const opts = (t: ReturnType<typeof mapTransport>) => ({ transport: t.transport, clock: fakeClock(), limiter: new DomainLimiter() });

  it("a place id shape in an extracted value fails the crawl loudly", async () => {
    const t = homeWith({ "@type": "LocalBusiness", name: "ChIJN1t0tDeuEmsRUsoyG83frY4", telephone: "586-555-0100" });
    await expect(discover("https://maps-hazard.test/", opts(t))).rejects.toBeInstanceOf(MapsContentInCrawlError);
  });

  it("a places resource name in a service fails the crawl, naming the marker class", async () => {
    const t = homeWith({
      "@type": "LocalBusiness",
      hasOfferCatalog: { itemListElement: [{ itemOffered: { name: "places/AbCdEf123456" } }] },
    });
    await expect(discover("https://maps-hazard.test/", opts(t))).rejects.toThrow(/places_resource_name/);
  });

  it("a Maps embed on the page is not output, so it does not fail the crawl", async () => {
    const embed =
      '<iframe src="https://www.google.com/maps/embed?pb=hazard"></iframe><a href="https://maps.google.com/?q=hazard">Get directions</a>';
    const t = homeWith({ "@type": "LocalBusiness", name: "Harbor Marine Service", telephone: "586-555-0100" }, embed);
    const result = await discover("https://maps-hazard.test/", opts(t));
    expect(values(result, "displayName")).toEqual(["Harbor Marine Service"]);
    expect(JSON.stringify(result)).not.toMatch(/google/i);
    expect(t.requests.every((r) => r.host === "maps-hazard.test")).toBe(true);
  });
});

describe("the origin is a pointer, consumed in process", () => {
  it("drops the path and query the caller supplied, and logs the registered domain only", async () => {
    const { served, promise } = run("kowalski-plumbing", "kowalski-plumbing.test", {
      origin: "https://kowalski-plumbing.test/landing/spring-promo?utm_source=gmaps&lead=8812",
    });
    const result = await promise;
    expect(served.paths()).toEqual(["/robots.txt", "/"]);
    const log = JSON.stringify(result.log);
    expect(log).not.toContain("utm_source");
    expect(log).not.toContain("spring-promo");
    expect(log).not.toContain("https://");
    expect(result.log.domain).toBe("kowalski-plumbing.test");
    expect(result.domain).toBe("kowalski-plumbing.test");
  });

  it("refuses Google surfaces, social platforms, directories and private hosts before any request", async () => {
    const t = mapTransport({});
    for (const origin of [
      "https://www.google.com/maps/place/x",
      "https://g.page/some-business",
      "https://acme.business.site/",
      "https://www.facebook.com/acme",
      "https://www.yelp.com/biz/acme",
      "https://www.bbb.org/us/mi/acme",
      "https://val.apps.lara.state.mi.us/",
      "http://localhost:3000/",
      "http://169.254.169.254/latest/meta-data",
      "https://acme.test:8443/",
      "ftp://acme.test/",
      "not a url",
    ]) {
      await expect(discover(origin, { transport: t.transport, clock: fakeClock() }), origin).rejects.toBeInstanceOf(CrawlRefusedError);
    }
    expect(t.requests).toHaveLength(0);
  });

  it("a refusal never quotes the URL it was given", async () => {
    try {
      await discover("https://www.facebook.com/secret-lead-path?id=4242", { transport: mapTransport({}).transport });
      expect.unreachable();
    } catch (err) {
      expect(String((err as Error).message)).not.toContain("secret-lead-path");
      expect(String((err as Error).message)).not.toContain("4242");
    }
  });
});

describe("the module is structurally model-free and database-free", () => {
  const dir = __dirname;
  const sources = readdirSync(dir)
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .map((f) => ({ f, text: readFileSync(join(dir, f), "utf8") }));

  it("imports no provider, no prompt, and no database client", () => {
    for (const { f, text } of sources) {
      expect(text, f).not.toMatch(/from\s+["']@\/lib\/providers/);
      expect(text, f).not.toMatch(/from\s+["']@\/lib\/prompts/);
      expect(text, f).not.toMatch(/from\s+["'][^"']*supabase[^"']*["']/i);
      expect(text, f).not.toMatch(/\.from\(\s*["'](?:public\.)?leads["']/);
      expect(text, f).not.toMatch(/\bcreateClient\b/);
    }
  });

  it("writes nothing to the console, so the origin cannot leak through a log line", () => {
    for (const { f, text } of sources) expect(text, f).not.toMatch(/\bconsole\./);
  });
});

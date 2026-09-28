import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { EXIT, operatorUrl, runDiscoverCli, slugFromDomain } from "./cli";
import { DomainLimiter } from "./fetcher";
import { fakeClock, mapTransport, publicResolver, siteTransport } from "./testing";

/**
 * The operator CLI, driven exactly as `scripts/discover-run.ts` drives it but
 * with a fixture transport, a fake clock and a temp store root. Zero network.
 */

const root = mkdtempSync(join(tmpdir(), "northlight-discover-cli-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  return { io: { out: (l: string) => out.push(l), err: (l: string) => err.push(l) }, out, err };
}

function deps(transport: ReturnType<typeof mapTransport>["transport"]) {
  return { root, discoverOptions: { transport, resolver: publicResolver, clock: fakeClock(), limiter: new DomainLimiter() } };
}

describe("npm run discover -- <url> [slug]", () => {
  const TYPED = "https://great-lakes-electric.test/landing/spring?lead=7731&utm_source=maps";

  it("streams the crawl, writes candidates.json under an opaque default slug, and exits 0", async () => {
    const site = siteTransport("great-lakes-electric", "great-lakes-electric.test");
    const { io, out, err } = capture();
    const code = await runDiscoverCli(["--", TYPED], io, deps(site.transport));
    expect(code).toBe(EXIT.written);
    expect(err).toEqual([]);

    // The typed URL appears once, on the first line, and nowhere else.
    expect(out[0]).toContain(TYPED);
    expect(out.filter((l) => l.includes("lead=7731"))).toHaveLength(1);

    const kinds = out.map((l) => l.split(/\s+/)[0]);
    expect(kinds).toContain("robots");
    expect(kinds).toContain("page");
    expect(kinds).toContain("sitemap");
    expect(kinds).toContain("accept");
    expect(kinds).toContain("refuse");
    expect(out.find((l) => l.startsWith("page") && l.includes("/About-Us.html"))).toMatch(/\/About-Us\.html\s+nav\s+fetched\s+200\s+[\d.]+ (?:K?B)\s+\d+ ms/);
    expect(out.find((l) => l.startsWith("page") && l.includes("/our-services/ "))).toMatch(/sitemap\s+fetched/);
    expect(out.find((l) => l.startsWith("accept") && l.includes("phone"))).toContain("2315550163");
    expect(out.find((l) => l.startsWith("accept") && l.includes("hours"))).toContain("mon tue wed thu fri 07:30 to 16:30");
    // A refusal names field, reason and method, never the refused text.
    const refusals = out.filter((l) => l.startsWith("refuse"));
    expect(refusals.some((l) => /services\s+superlative/.test(l))).toBe(true);
    expect(refusals.join("\n")).not.toMatch(/Licensed|Generator/);

    const summary = out.find((l) => l.startsWith("summary"));
    expect(summary).toMatch(/16 candidate\(s\)/);
    // Compliance C1: the default slug is opaque, never derived from the domain.
    const wrote = out.find((l) => l.startsWith("wrote")) ?? "";
    const slugMatch = wrote.match(/(op-[0-9a-f]{8})/);
    expect(slugMatch, "default slug is op-<hex>").not.toBeNull();
    const slug = slugMatch![1] ?? "";
    expect(slug).not.toBe("");
    expect(wrote).not.toContain("great-lakes-electric-test");
    const path = join(root, slug, "candidates.json");
    expect(wrote).toContain(path);
    expect(out.at(-1)).toContain(`/ops/prospects/${slug}`);

    // What landed on disk carries no trace of what was typed beyond the host.
    const text = readFileSync(path, "utf8");
    for (const fragment of ["landing", "spring", "lead=", "7731", "utm_source"]) expect(text, fragment).not.toContain(fragment);
    expect(site.paths().some((p) => p.includes("landing"))).toBe(false);
  });

  it("an explicit slug wins, and a bare domain is read as https", async () => {
    const site = siteTransport("lakeshore-roofing", "lakeshore-roofing.test");
    const { io, out } = capture();
    const code = await runDiscoverCli(["lakeshore-roofing.test", "prospect-x"], io, deps(site.transport));
    expect(code).toBe(EXIT.written);
    expect(out[0]).toContain("https://lakeshore-roofing.test");
    expect(existsSync(join(root, "prospect-x", "candidates.json"))).toBe(true);
  });

  it("a crawl robots stops is dropped with exit 1 and nothing written", async () => {
    const t = mapTransport({
      "https://closed-shop.test/robots.txt": { headers: { "content-type": "text/plain" }, body: "User-agent: *\nDisallow: /\n" },
    });
    const { io, out } = capture();
    const code = await runDiscoverCli(["https://closed-shop.test/"], io, deps(t.transport));
    expect(code).toBe(EXIT.dropped);
    expect(out.some((l) => l.startsWith("dropped"))).toBe(true);
    expect(out.find((l) => l.startsWith("summary"))).toContain("robots_disallowed_home");
    expect(existsSync(join(root, "closed-shop-test"))).toBe(false);
  });

  it("usage errors exit 2 before any request", async () => {
    const t = mapTransport({});
    for (const argv of [[], ["a.test", "b", "c"], ["--force", "a.test"], ["https://a.test/", "Bad Slug!"], ["https://a.test/", "../escape"]]) {
      const { io, err } = capture();
      expect(await runDiscoverCli(argv, io, deps(t.transport)), JSON.stringify(argv)).toBe(EXIT.usage);
      expect(err.length).toBeGreaterThan(0);
    }
    expect(t.requests).toHaveLength(0);
  });

  it("a refused origin exits 2 without a request and without quoting the path", async () => {
    const t = mapTransport({});
    const { io, err } = capture();
    const code = await runDiscoverCli(["https://www.facebook.com/secret-lead-path?id=4242"], io, deps(t.transport));
    expect(code).toBe(EXIT.usage);
    expect(err.join("\n")).toContain("not_own_site");
    expect(err.join("\n")).not.toContain("secret-lead-path");
    expect(t.requests).toHaveLength(0);
  });

  it("a Maps-scan hit exits 3 with marker classes only, and writes nothing", async () => {
    const placeId = "ChIJN1t0tDeuEmsRUsoyG83frY4";
    const t = mapTransport({
      "https://maps-hazard.test/robots.txt": { status: 404 },
      "https://maps-hazard.test/": {
        headers: { "content-type": "text/html" },
        body: `<script type="application/ld+json">${JSON.stringify({ "@type": "LocalBusiness", name: placeId, telephone: "586-555-0100" })}</script>`,
      },
    });
    const { io, out, err } = capture();
    const code = await runDiscoverCli(["https://maps-hazard.test/"], io, deps(t.transport));
    expect(code).toBe(EXIT.mapsHit);
    expect(err.join("\n")).toMatch(/marker classes/);
    expect([...out, ...err].join("\n")).not.toContain(placeId);
    expect(existsSync(join(root, "maps-hazard-test"))).toBe(false);
  });

  it("--help prints usage and exits 0", async () => {
    const { io, out } = capture();
    expect(await runDiscoverCli(["--help"], io)).toBe(EXIT.written);
    expect(out.join("\n")).toMatch(/exit codes: 0 written, 1 dropped/);
  });
});

describe("helpers", () => {
  it("slugFromDomain makes a valid store slug from a registered domain", () => {
    expect(slugFromDomain("great-lakes-electric.test")).toBe("great-lakes-electric-test");
    expect(slugFromDomain("Acme.CO.UK")).toBe("acme-co-uk");
    expect(slugFromDomain("...")).toBeNull();
    expect(slugFromDomain(`${"a".repeat(70)}.com`)?.length).toBeLessThanOrEqual(64);
  });

  it("operatorUrl adds https only when no scheme was typed", () => {
    expect(operatorUrl("example.com")).toBe("https://example.com");
    expect(operatorUrl(" http://example.com/ ")).toBe("http://example.com/");
    expect(operatorUrl("ftp://example.com")).toBe("ftp://example.com");
  });
});

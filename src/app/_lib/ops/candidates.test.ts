import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { discover } from "@/lib/pipeline/discover/discover";
import { DomainLimiter } from "@/lib/pipeline/discover/fetcher";
import { writeCandidates } from "@/lib/pipeline/discover/store";
import { fakeClock, siteTransport } from "@/lib/pipeline/discover/testing";
import { FACT_FIELDS, type DiscoverResult } from "@/lib/schemas/discover";
import { loadCandidatesView, loadProspectDetail, pathOnly, readDiscoveredVia } from "./candidates";
import { makeOpsFixture, writeProspect, type OpsFixture } from "./testing";

/**
 * The crawl detail loader, against real files in a temp directory. Every
 * candidates file is written by `writeCandidates`, the DISCOVER store's own
 * writer, and one of them comes from a full `discover` run over a vendored
 * fixture site through the discover module's own transport double, so a
 * change to the crawler's output shape breaks this test rather than the page.
 */

const DOMAIN = "detail-fixture-roofing.test";
const SOURCE = `https://www.${DOMAIN}/contact-us?utm_source=x`;

function handBuiltResult(): DiscoverResult {
  const at = "2026-09-23T14:00:00.000Z";
  const expires = "2026-12-22T14:00:00.000Z";
  const prov = { sourceUrl: SOURCE, crawledAt: at, expiresAt: expires, source: "own_site" as const };
  return {
    domain: DOMAIN,
    candidates: [
      { field: "phone", value: "5865550199", method: "tel_link", ...prov },
      { field: "displayName", value: "Detail Fixture Roofing", method: "json_ld", ...prov },
      { field: "displayName", value: "Detail Fixture", method: "title", ...prov },
      {
        field: "hours",
        value: { days: ["mon", "tue", "wed", "thu", "fri"], opens: "07:00", closes: "17:00" },
        method: "json_ld",
        ...prov,
      },
    ],
    log: {
      domain: DOMAIN,
      userAgent: "NorthlightBot/1.0 (fixture)",
      startedAt: at,
      finishedAt: "2026-09-23T14:00:09.500Z",
      durationMs: 9500,
      requests: 4,
      bytes: 48213,
      stoppedBy: "completed",
      robots: [{ hostLabel: "www", state: "parsed", status: 200 }],
      pages: [
        { path: "/", outcome: "fetched", status: 200, bytes: 30000, ms: 120 },
        { path: "/contact-us", outcome: "fetched", status: 200, bytes: 18213, ms: 95 },
        { path: "/admin", outcome: "robots_disallowed", bytes: 0, ms: 0 },
      ],
      refusals: [
        { field: "services", method: "nav_link", path: "/", reason: "rhetoric" },
        { field: "displayName", method: "title", path: "/", reason: "superlative" },
        { field: "services", method: "nav_link", path: "/contact-us", reason: "rhetoric" },
      ],
    },
  };
}

let fixture: OpsFixture;

beforeEach(async () => {
  fixture = makeOpsFixture();
});

afterEach(() => {
  fixture.cleanup();
});

describe("loadProspectDetail", () => {
  it("is not_found for a slug with neither facts.json nor candidates.json", async () => {
    expect(await loadProspectDetail("nobody-here", fixture.roots)).toEqual({ status: "not_found" });
  });

  it("is not_found for an empty prospect directory, since neither file exists", async () => {
    mkdirSync(join(fixture.roots.prospectsRoot, "empty-dir"), { recursive: true });
    expect(await loadProspectDetail("empty-dir", fixture.roots)).toEqual({ status: "not_found" });
  });

  it("is not_found, not a throw, for a slug outside the store's slug rule", async () => {
    await writeProspect(fixture.roots, "real-one");
    for (const slug of ["..", "../real-one", "Real-One", "a/b", "", "-lead"]) {
      expect(await loadProspectDetail(slug, fixture.roots), slug).toEqual({ status: "not_found" });
    }
  });

  it("returns the listing's own summary row and an absent crawl for a facts-only prospect", async () => {
    await writeProspect(fixture.roots, "facts-only");
    const detail = await loadProspectDetail("facts-only", fixture.roots);
    expect(detail.status).toBe("found");
    if (detail.status !== "found") return;
    expect(detail.prospect?.slug).toBe("facts-only");
    expect(detail.prospect?.businessName).toBe("Testbed Roofing");
    expect(detail.candidates).toEqual({ status: "absent" });
  });

  it("returns candidates with no prospect row for a candidates-only slug", async () => {
    writeCandidates("crawl-only", handBuiltResult(), fixture.roots.prospectsRoot);
    const detail = await loadProspectDetail("crawl-only", fixture.roots);
    expect(detail.status).toBe("found");
    if (detail.status !== "found") return;
    expect(detail.prospect).toBeNull();
    expect(detail.candidates.status).toBe("ok");
  });

  it("returns both when the slug has facts.json and candidates.json", async () => {
    await writeProspect(fixture.roots, "both-files");
    writeCandidates("both-files", handBuiltResult(), fixture.roots.prospectsRoot);
    const detail = await loadProspectDetail("both-files", fixture.roots);
    if (detail.status !== "found") throw new Error("expected found");
    expect(detail.prospect?.businessName).toBe("Testbed Roofing");
    expect(detail.candidates.status).toBe("ok");
  });
});

describe("loadCandidatesView", () => {
  it("groups candidates by field in FACT_FIELDS order and lists the fields the crawl missed", async () => {
    writeCandidates("grouped", handBuiltResult(), fixture.roots.prospectsRoot);
    const view = loadCandidatesView("grouped", fixture.roots);
    if (view.status !== "ok") throw new Error(`expected ok, got ${view.status}`);

    expect(view.candidateCount).toBe(4);
    expect(view.found.map((g) => g.field)).toEqual(["displayName", "phone", "hours"]);
    expect(view.found[0]?.candidates.map((c) => c.value)).toEqual(["Detail Fixture Roofing", "Detail Fixture"]);
    expect(view.found[2]?.candidates[0]?.value).toBe("mon tue wed thu fri 07:00 to 17:00");
    expect(view.missing).toEqual(FACT_FIELDS.filter((f) => !["displayName", "phone", "hours"].includes(f)));
  });

  it("carries per-field provenance as path and dates, never the full source URL or the domain", async () => {
    writeCandidates("provenance", handBuiltResult(), fixture.roots.prospectsRoot);
    const view = loadCandidatesView("provenance", fixture.roots);
    if (view.status !== "ok") throw new Error("expected ok");

    const phone = view.found.find((g) => g.field === "phone")?.candidates[0];
    expect(phone).toEqual({
      value: "5865550199",
      method: "tel_link",
      sourcePath: "/contact-us",
      crawledAt: "2026-09-23T14:00:00.000Z",
      expiresAt: "2026-12-22T14:00:00.000Z",
    });

    // Compliance ruling 2026-09-23d condition 4: neither the domain nor a
    // full source URL is rendered. The whole view is what the page can
    // reach, so neither may appear anywhere in it, including the query.
    const everything = JSON.stringify(view);
    expect(everything).not.toContain(DOMAIN);
    expect(everything).not.toContain("https://");
    expect(everything).not.toContain("utm_source");
  });

  it("aggregates the crawl log: pages, robots, refusals counted per reason code", async () => {
    writeCandidates("log-agg", handBuiltResult(), fixture.roots.prospectsRoot);
    const view = loadCandidatesView("log-agg", fixture.roots);
    if (view.status !== "ok") throw new Error("expected ok");

    expect(view.crawl.pages.map((p) => [p.path, p.outcome, p.status, p.discoveredVia])).toEqual([
      ["/", "fetched", 200, null],
      ["/contact-us", "fetched", 200, null],
      ["/admin", "robots_disallowed", null, null],
    ]);
    expect(view.crawl.robots).toEqual([{ hostLabel: "www", state: "parsed", status: 200 }]);
    expect(view.crawl.refusalTotal).toBe(3);
    expect(view.crawl.refusals).toEqual([
      { reason: "rhetoric", count: 2, fields: ["services"] },
      { reason: "superlative", count: 1, fields: ["displayName"] },
    ]);
    expect(view.crawl.stoppedBy).toBe("completed");
  });

  it("reads a real crawler output: discover over a vendored fixture site, written by writeCandidates", async () => {
    const host = "lakeshore-roofing.test";
    const served = siteTransport("lakeshore-roofing", host);
    const result = await discover(`https://${host}/`, {
      transport: served.transport,
      clock: fakeClock(),
      limiter: new DomainLimiter(),
    });
    writeCandidates("lakeshore", result, fixture.roots.prospectsRoot);

    const view = loadCandidatesView("lakeshore", fixture.roots);
    if (view.status !== "ok") throw new Error(`expected ok, got ${JSON.stringify(view)}`);
    expect(view.candidateCount).toBe(result.candidates.length);
    expect(view.found.find((g) => g.field === "phone")?.candidates.map((c) => c.value)).toEqual(["5865550142"]);
    expect(view.crawl.pages.length).toBe(result.log.pages.length);
    expect(view.crawl.pages.every((p) => p.path.startsWith("/"))).toBe(true);
    for (const group of view.found) {
      for (const c of group.candidates) expect(c.sourcePath.startsWith("/")).toBe(true);
    }
    // The fixture's email value legitimately carries its host (an own-site
    // fact). Outside that value, the host must not appear: no domain field,
    // no full source URL.
    const text = JSON.stringify(view);
    expect(text).not.toContain("https://");
    expect(text).not.toContain('"domain"');
    expect(text.replaceAll(`office@${host}`, "")).not.toContain(host);
  });

  it("is absent, not an error, when the slug has no candidates.json", async () => {
    await writeProspect(fixture.roots, "no-crawl");
    expect(loadCandidatesView("no-crawl", fixture.roots)).toEqual({ status: "absent" });
  });

  it("turns a file that fails the schema into an error with the error name only, never the contents", async () => {
    const dir = join(fixture.roots.prospectsRoot, "bad-shape");
    mkdirSync(dir, { recursive: true });
    const bad = { ...handBuiltResult(), schemaVersion: 1, slug: "bad-shape", smuggled: "We are the best roofer in town" };
    writeFileSync(join(dir, "candidates.json"), JSON.stringify(bad), "utf8");

    const view = loadCandidatesView("bad-shape", fixture.roots);
    expect(view).toEqual({ status: "error", errorName: "ZodError" });
    expect(JSON.stringify(view)).not.toContain("best roofer");
    expect(JSON.stringify(view)).not.toContain(DOMAIN);
  });

  it("turns unparseable JSON into an error with the error name only", async () => {
    const dir = join(fixture.roots.prospectsRoot, "not-json");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "candidates.json"), `{ "domain": "${DOMAIN}", oops`, "utf8");

    const view = loadCandidatesView("not-json", fixture.roots);
    expect(view).toEqual({ status: "error", errorName: "SyntaxError" });
  });

  it("keeps a broken candidates file from hiding the slug: the detail is still found", async () => {
    const dir = join(fixture.roots.prospectsRoot, "broken-crawl");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "candidates.json"), "[]", "utf8");
    const detail = await loadProspectDetail("broken-crawl", fixture.roots);
    expect(detail).toEqual({
      status: "found",
      slug: "broken-crawl",
      prospect: null,
      candidates: { status: "error", errorName: "ZodError" },
    });
  });
});

describe("helpers", () => {
  it("pathOnly drops scheme, host, query and fragment", async () => {
    expect(pathOnly("https://www.example.test/services/roof-repair?x=1#top")).toBe("/services/roof-repair");
    expect(pathOnly("https://example.test")).toBe("/");
    expect(pathOnly("not a url")).toBe("(unreadable)");
  });

  it("readDiscoveredVia renders the field when present and tolerates its absence", async () => {
    expect(readDiscoveredVia({ path: "/" })).toBeNull();
    expect(readDiscoveredVia({ path: "/", discoveredVia: undefined })).toBeNull();
    expect(readDiscoveredVia({ path: "/about", discoveredVia: "nav" })).toBe("nav");
    expect(readDiscoveredVia({ path: "/about", discoveredVia: { kind: "sitemap" } })).toBe('{"kind":"sitemap"}');
  });
});

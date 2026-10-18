import { describe, expect, it } from "vitest";
import { SAMPLES_GALLERY_APPROVED } from "../_components/launch-flags";
import { GET, generateStaticParams } from "./[slug]/[[...path]]/route";
import SamplesPage from "./page";

/**
 * SG9's last line: "The route is reviewed here under rule 6 with screenshots
 * at 390 and 1280 before it serves." Until that review turns the flag on, the
 * gallery and every sample page are the plain 404, noindex included.
 */
describe("the sample routes while SAMPLES_GALLERY_APPROVED is off", () => {
  it("the flag is off in the committed code", () => {
    expect(SAMPLES_GALLERY_APPROVED).toBe(false);
  });

  it("every sample page is the plain 404, with the noindex header", async () => {
    for (const [slug, path] of [
      ["tessaloma-plumbing", undefined],
      ["tessaloma-plumbing", ["clogged-drains"]],
      ["cobbanridge-roofing", undefined],
      ["cobbanridge-roofing", ["roof-replacement"]],
      ["halvernook-heating-cooling", undefined],
      ["halvernook-heating-cooling", ["heat-pumps"]],
      ["quarrenby-marine", undefined],
      ["quarrenby-marine", ["winterizing"]],
      ["nope", undefined],
    ] as const) {
      const res = await GET(new Request("https://customerready.app/samples/x"), {
        params: Promise.resolve({ slug, ...(path ? { path: [...path] } : {}) }),
      });
      expect(res.status).toBe(404);
      expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      expect(await res.text()).not.toContain("Sample site.");
    }
  });

  it("no sample page is generated at build", () => {
    expect(generateStaticParams()).toEqual([]);
  });

  it("the gallery is notFound()", () => {
    let digest = "";
    try {
      SamplesPage();
    } catch (err) {
      digest = String((err as { digest?: unknown }).digest ?? "");
    }
    expect(digest).toMatch(/404/);
  });
});

describe("SG5: no sitemap lists a sample page, and robots.txt does not hide them", () => {
  // Issue #26 added `src/app/robots.ts` and `src/app/sitemap.ts`. The sitemap
  // may list the gallery, `/samples`, while its flag is on (issue #43); it
  // may never list `/samples/<slug>`, and robots.txt may disallow neither.
  it("the sitemap names no sample page with the gallery flag on or off", async () => {
    const { sitemapPaths } = await import("../../_lib/crawl");
    for (const samples of [false, true]) {
      expect(sitemapPaths({ samples, privacy: true, terms: true }).filter((p) => p.startsWith("/samples/"))).toEqual([]);
    }
  });

  it("robots.txt disallows nothing a sample page or the gallery sits under", async () => {
    const { default: robots } = await import("../../robots");
    const out = robots();
    const rules = Array.isArray(out.rules) ? out.rules : [out.rules];
    const disallow = rules.flatMap((r) => (Array.isArray(r.disallow) ? r.disallow : r.disallow ? [r.disallow] : []));
    for (const p of ["/samples", "/samples/quarrenby-marine", "/samples/quarrenby-marine/winterizing"]) {
      expect(disallow.some((d) => p.startsWith(d)), p).toBe(false);
    }
  });

  it("no static sitemap or robots file in public/ shadows or bypasses the two routes", async () => {
    const { readdirSync } = await import("node:fs");
    const { join } = await import("node:path");
    expect(readdirSync(join(process.cwd(), "public")).filter((n) => /^(sitemap|robots)/i.test(n))).toEqual([]);
  });
});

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

describe("SG5: no sitemap lists a sample, and robots.txt does not hide them", () => {
  it("no sitemap or robots file in the app or public/ names /samples", async () => {
    const { readdirSync, readFileSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/^(sitemap|robots)/i.test(name) && readFileSync(p, "utf8").includes("/samples")) hits.push(p);
      }
    };
    walk(join(process.cwd(), "src/app"));
    walk(join(process.cwd(), "public"));
    expect(hits).toEqual([]);
  });
});

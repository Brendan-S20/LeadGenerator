import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HERO_BUTTON_START } from "../_components/landing-copy";
import { SAMPLES_GALLERY_APPROVED } from "../_components/launch-flags";
import { GET, generateStaticParams } from "./[slug]/[[...path]]/route";
import SamplesPage from "./page";
import { SAMPLE_BAR_HTML } from "./_lib/document";
import { SAMPLES_PHOTO_NOTE } from "./_lib/copy";

const SLUGS = ["tessaloma-plumbing", "cobbanridge-roofing", "halvernook-heating-cooling"];

describe("the approved samples with the committed flag and real fixtures", () => {
  it("lists exactly the three approved demos in the live gallery", () => {
    expect(SAMPLES_GALLERY_APPROVED).toBe(true);
    const html = renderToStaticMarkup(SamplesPage());
    expect(html.match(/data-sample=/g)).toHaveLength(3);
    for (const slug of SLUGS) expect(html).toContain(`data-sample="${slug}"`);
    // Issue #82 (MM1-F2): every card carries its committed thumbnail, with SG4(c)'s alt.
    expect(html.match(/<img class="sample-thumb"/g)).toHaveLength(3);
    for (const slug of SLUGS) expect(html).toContain(`src="/marketing/samples/${slug}/laptop-640.webp"`);
    expect(html).toContain('alt="Sample site for a made-up heating and cooling business"');
    // Issue #82, docs/03 SG7 amendment 2026-10-27: the gallery says the photos are stock, once, under the intro.
    expect(SAMPLES_PHOTO_NOTE).toBe("The photos are stock photos, not pictures of a real business or its work.");
    expect(html.split(SAMPLES_PHOTO_NOTE)).toHaveLength(2);
    expect(html.indexOf(SAMPLES_PHOTO_NOTE)).toBeGreaterThan(html.indexOf('class="np-lead samples-intro"'));
    expect(html.indexOf(SAMPLES_PHOTO_NOTE)).toBeLessThan(html.indexOf('class="samples-grid"'));
  });

  it("offers the start button once, after the cards", () => {
    const html = renderToStaticMarkup(SamplesPage());
    const button = `<a class="np-btn np-btn-primary" href="/start">${HERO_BUTTON_START}</a>`;
    expect(html.split(button)).toHaveLength(2);
    expect(html.indexOf(button)).toBeGreaterThan(html.lastIndexOf('class="np-card sample-card"'));
  });

  it("lets the three cards fill a wide row, with no empty fourth column (#414)", () => {
    const html = renderToStaticMarkup(SamplesPage());
    expect(html).toContain("grid-template-columns:repeat(auto-fit,minmax(260px,1fr))");
    expect(html).not.toContain("auto-fill");
  });

  it("generates and serves every approved demo page with its label and noindex", async () => {
    const params = generateStaticParams();
    expect([...new Set(params.map((p) => p.slug))].sort()).toEqual([...SLUGS].sort());
    for (const slug of SLUGS) expect(params).toContainEqual({ slug, path: [] });
    for (const param of params) {
      const res = await GET(new Request("https://customerready.app/samples/x"), {
        params: Promise.resolve(param),
      });
      expect(res.status, `${param.slug}/${param.path.join("/")}`).toBe(200);
      expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      const html = await res.text();
      expect(html).toContain(SAMPLE_BAR_HTML);
      expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
      // G1: these three demos omit license credentials entirely.
      expect(html).not.toMatch(/SAMPLE-\d+|(?:licen[cs]e|ROC)\s*(?:#|number|no\.)/i);
    }
  });
});

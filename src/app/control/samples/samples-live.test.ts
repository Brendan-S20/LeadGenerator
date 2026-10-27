import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SAMPLES_GALLERY_APPROVED } from "../_components/launch-flags";
import { GET, generateStaticParams } from "./[slug]/[[...path]]/route";
import SamplesPage from "./page";
import { SAMPLE_BAR_HTML } from "./_lib/document";

const SLUGS = ["tessaloma-plumbing", "cobbanridge-roofing", "halvernook-heating-cooling"];

describe("the approved samples with the committed flag and real fixtures", () => {
  it("lists exactly the three approved demos in the live gallery", () => {
    expect(SAMPLES_GALLERY_APPROVED).toBe(true);
    const html = renderToStaticMarkup(SamplesPage());
    expect(html.match(/data-sample=/g)).toHaveLength(3);
    for (const slug of SLUGS) expect(html).toContain(`data-sample="${slug}"`);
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

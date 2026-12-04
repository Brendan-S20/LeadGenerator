import { describe, expect, it } from "vitest";
import { loadSampleFixture } from "@/lib/pipeline/fixture-samples";
import { renderSite } from "./html";

/**
 * Issue #424: the direction's alert ribbon (the record's response promise,
 * above the header) was a bare div outside every landmark, so axe flagged
 * `region` and landmark navigation skipped it. It is a labelled aside, like
 * the offer bar, with the same text and the same `.alert` styling.
 */
describe("the alert ribbon is a labelled landmark (#424)", () => {
  const s = loadSampleFixture("halvernook-heating-cooling");
  const html = renderSite({
    facts: s.facts,
    plan: s.plan,
    pages: s.pages,
    activePath: "/",
    siteUrl: "https://preview.invalid",
    ...(s.proof ? { proof: s.proof } : {}),
  });

  it("renders the ribbon as an aside named Response time, before the header", () => {
    const ribbon = /<aside class="alert" aria-label="Response time"><div class="wrap"><p>[^<]+<\/p><\/div><\/aside>\s*<header>/;
    expect(html).toMatch(ribbon);
    expect(html).not.toContain('<div class="alert">');
  });
});

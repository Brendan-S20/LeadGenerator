import { describe, expect, it } from "vitest";
import { THEME_IDS } from "@/lib/design/themes";
import { loadSampleFixture } from "@/lib/pipeline/fixture-samples";
import { renderSite } from "./html";

/** Issue #626: a page with no hero (/about on the test site) was served with no h1. */
const s = loadSampleFixture("tessaloma-plumbing");
const PATH = "/contact";

function render(themeId: (typeof THEME_IDS)[number], hero: boolean): string {
  const pages = s.pages.map((p) =>
    p.path === PATH && !hero ? { ...p, sections: p.sections.filter((x) => x.kind !== "hero") } : p,
  );
  return renderSite({ facts: s.facts, plan: { ...s.plan, theme: themeId }, pages, activePath: PATH, siteUrl: "https://preview.invalid" });
}

describe("a page without a hero still has one h1 (#626)", () => {
  it.each(THEME_IDS)("%s: the first band's heading is the h1, sized as a band heading", (themeId) => {
    const html = render(themeId, false);
    expect(html.match(/<h1[\s>]/g) ?? []).toHaveLength(1);
    expect(html.indexOf('<h1 class="h2">')).toBeGreaterThan(-1);
    expect(html.indexOf('<h1 class="h2">')).toBeLessThan(html.indexOf("<h2>"));
    expect(html).toContain("h1.h2{font-size:var(--f-h2);");
    // A theme that numbers its bands numbers this one too.
    expect(html.includes(".band h1.h2::before{counter-increment:band")).toBe(html.includes(".band h2::before{counter-increment:band"));
  });

  it("leaves a page with a hero as it was", () => {
    const html = render(THEME_IDS[0], true);
    expect(html.match(/<h1[\s>]/g) ?? []).toHaveLength(1);
    expect(html).not.toContain("h1.h2");
  });
});

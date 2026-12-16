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

/** Every heading's level in page order, as a screen reader gets it: `aria-level` over the tag's own. */
function levels(html: string): number[] {
  return [...html.matchAll(/<h([1-6])\b([^>]*)>/g)].map((m) => Number(/aria-level="(\d)"/.exec(m[2] ?? "")?.[1] ?? m[1]));
}

describe("the headings under a band heading drawn as the h1 skip no level (#813)", () => {
  /* The test site's About page: no hero, and a first band with items. */
  const items = ["Attic check", "Written quote"].map((title) => ({ title, text: "We do this on every job.", honest: true }));
  function about(themeId: (typeof THEME_IDS)[number], hero: boolean): string {
    const pages = s.pages.map((p) => {
      if (p.path !== PATH) return p;
      const bands = p.sections.filter((x) => x.kind !== "hero");
      const first = { ...bands[0]!, kind: "about" as const, items };
      return { ...p, sections: [...(hero ? p.sections.filter((x) => x.kind === "hero") : []), first, ...bands.map((b) => ({ ...b, items }))] };
    });
    return renderSite({ facts: s.facts, plan: { ...s.plan, theme: themeId }, pages, activePath: PATH, siteUrl: "https://preview.invalid" });
  }

  it.each(THEME_IDS)("%s: h1, then level 2 items, and later bands as before", (themeId) => {
    const html = about(themeId, false);
    const got = levels(html);
    expect(got.slice(0, 5)).toEqual([1, 2, 2, 2, 3]);
    got.forEach((level, i) => expect(level - (got[i - 1] ?? 0), `heading ${i}`).toBeLessThanOrEqual(1));
    expect(html.match(/<h3 aria-level="2">/g)).toHaveLength(items.length);
  });

  it("leaves a page with a hero as it was", () => {
    expect(about(THEME_IDS[0], true)).not.toContain("aria-level");
  });
});

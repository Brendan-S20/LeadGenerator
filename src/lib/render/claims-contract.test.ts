import { describe, expect, it } from "vitest";
import { BusinessFacts, SitePage, SitePlan } from "@/lib/schemas/site";
import { THEME_IDS } from "@/lib/design/themes";
import { claimInSection } from "@/lib/design/stock-positions";
import { TEMPLATE_WORDS, establishedMark, foundedLine } from "@/lib/industry/fact-templates";
import { drawTemplates, renderSite, type RenderInput } from "./html";

/**
 * ADR-0026 in the renderer. Contract 1 (absent or 1) is today's page byte for
 * byte; contract 2 also draws the template-owned facts where the pack already
 * put the section, in existing components, with no words of the renderer's
 * own. The whole-fixture byte compare (every fixture, five themes, banner on
 * and off) is the sprint kk21 proof in the journal; these hold the rules.
 */

const WARRANTY_SHORT = "Lifetime";
const WARRANTY_FITS = "10 year workmanship warranty, transferable once";
const WARRANTY_LONG = "24 months or 24,000 miles on parts and labor, whichever comes first, for repairs we do";

const factsWith = (extra: Record<string, unknown>) =>
  BusinessFacts.parse({
    tenantId: "11111111-1111-4111-8111-111111111111",
    legalName: "Vandenberg Roofing LLC",
    displayName: "Vandenberg Roofing",
    phone: "(313) 884-0142",
    city: "Grosse Pointe Woods",
    region: "MI",
    jobsCompleted: 1412,
    licenses: [{ kind: "Michigan Residential Builder", number: "2102214887" }],
    services: [{ name: "Roof replacement" }],
    ...extra,
  });

const full = factsWith({ yearFounded: 1998, warranty: WARRANTY_FITS });
const bare = factsWith({});

const plan = SitePlan.parse({
  tone: "plainspoken",
  theme: "ironwood",
  pack: "trades_replacement",
  pages: [{ path: "/", title: "Roofing", navLabel: "Home", purpose: "Home", sections: ["hero", "trust_bar", "about", "warranty", "cta"] }],
});

const home = SitePage.parse({
  path: "/",
  title: "Roofing in Grosse Pointe Woods",
  metaDescription: "Roof replacement and repair in Grosse Pointe Woods, Michigan, from a small crew on the east side.",
  sections: [
    { kind: "hero", heading: "Roofing on the east side" },
    {
      kind: "trust_bar",
      heading: "Why us",
      signals: [
        { value: "1,412", label: "roofs done", sourceField: "jobsCompleted" },
        { value: "#2102214887", label: "Michigan builder license", sourceField: "licenses" },
      ],
    },
    { kind: "about", heading: "Who we are", body: "We still work the same few miles of the east side." },
    { kind: "warranty", heading: "What the warranty covers", eyebrow: "Warranty" },
    { kind: "cta", heading: "Talk to the owner" },
  ],
});

const input = (facts: BusinessFacts, extra: Partial<RenderInput> = {}): RenderInput => ({
  facts,
  plan,
  pages: [home],
  activePath: "/",
  siteUrl: "https://vandenberg.customerready.app",
  controlUrl: "https://control.example",
  ...extra,
});

const trustBarOf = (html: string) => html.match(/<section class="trustbar">[\s\S]*?<\/section>/)?.[0] ?? "";
const bandOf = (html: string, kind: string) =>
  html.match(new RegExp(`<section id="${kind}"[\\s\\S]*?</section>`))?.[0] ?? "";

describe("claims contract 1 renders as today", () => {
  it("is byte identical absent and at 1, in every theme, banner on and off", () => {
    for (const theme of THEME_IDS) {
      for (const previewBanner of [true, false]) {
        const base = input(full, { plan: { ...plan, theme }, previewBanner });
        expect(renderSite({ ...base, claimsContract: 1 })).toBe(renderSite(base));
      }
    }
  });

  it("draws no template beyond the proof strip and hero mark", () => {
    const html = renderSite(input(full));
    expect(trustBarOf(html)).not.toContain(TEMPLATE_WORDS.warranty);
    expect(trustBarOf(html)).not.toContain(TEMPLATE_WORDS.established);
    expect(bandOf(html, "about")).not.toContain(foundedLine(full)!);
    expect(html).not.toContain(WARRANTY_FITS);
    expect(html).not.toContain('data-span="row"><strong>');
  });

  it("draws the proof strip label and hero mark from the template module", () => {
    const html = renderSite(input(full));
    expect(html).toContain(`<span class="ps-v">1998</span><span class="ps-l">${TEMPLATE_WORDS.established}</span>`);
    expect(html).toContain(`<span class="hm-est">${establishedMark(full)}</span>`);
  });
});

describe("claims contract 2 draws the template-owned facts", () => {
  it("appends the warranty cell to the trust bar, verbatim, after the model's cells", () => {
    const bar = trustBarOf(renderSite(input(full, { claimsContract: 2 })));
    const cells = [...bar.matchAll(/<strong>([^<]*)<\/strong><span>([^<]*)<\/span>/g)].map((m) => [m[1], m[2]]);
    expect(cells).toEqual([
      ["1,412", "roofs done"],
      ["#2102214887", "Michigan builder license"],
      [TEMPLATE_WORDS.warranty, WARRANTY_FITS],
    ]);
  });

  it("does not repeat the proof strip's tenure cell in the trust bar one screen below it", () => {
    const html = renderSite(input(full, { claimsContract: 2 }));
    expect(html).toContain(`<span class="ps-l">${TEMPLATE_WORDS.established}</span>`);
    expect(trustBarOf(html)).not.toContain(TEMPLATE_WORDS.established);
  });

  it("draws the tenure cell in the trust bar on a page with no hero, where no proof strip carries it", () => {
    const heroless = { ...home, sections: home.sections.filter((s) => s.kind !== "hero") };
    const { page } = drawTemplates(heroless, full);
    const bar = page.sections.find((s) => s.kind === "trust_bar")!;
    expect(bar.signals.map((s) => [s.value, s.label])).toContainEqual(["1998", TEMPLATE_WORDS.established]);
  });

  it("gives a long template label a full row on a phone, with its CSS emitted only then", () => {
    const html = renderSite(input(full, { claimsContract: 2 }));
    expect(trustBarOf(html)).toContain(`<div class="tb-item" data-span="row"><strong>${TEMPLATE_WORDS.warranty}</strong>`);
    expect(html).toContain('.tb-item[data-span="row"]{grid-column:1/-1');

    const short = renderSite(input(factsWith({ yearFounded: 1998, warranty: WARRANTY_SHORT }), { claimsContract: 2 }));
    expect(trustBarOf(short)).toContain(`<div class="tb-item"><strong>${TEMPLATE_WORDS.warranty}</strong><span>${WARRANTY_SHORT}</span>`);
    expect(short).not.toContain('.tb-item[data-span="row"]');
  });

  it("draws a guarantee's cell under the module's own word (KK21-G1), and sources it to the warranty field", () => {
    const text = "Satisfaction guaranteed or we come back free";
    const bar = trustBarOf(renderSite(input(factsWith({ warranty: text }), { claimsContract: 2 })));
    expect(bar).toContain(`<strong>${TEMPLATE_WORDS.guarantee}</strong><span>${text}</span>`);
    const { page } = drawTemplates(home, factsWith({ yearFounded: 1998, warranty: text }));
    const signals = page.sections.find((s) => s.kind === "trust_bar")!.signals;
    expect(signals.at(-1)).toEqual({ value: TEMPLATE_WORDS.guarantee, label: text, sourceField: "warranty" });
  });

  it("keeps a warranty over the 50 character label off the trust bar, never cut, and draws it whole in the section", () => {
    const html = renderSite(input(factsWith({ warranty: WARRANTY_LONG }), { claimsContract: 2 }));
    expect(trustBarOf(html)).not.toContain(TEMPLATE_WORDS.warranty);
    expect(bandOf(html, "warranty")).toContain(`<p class="band-lead">${WARRANTY_LONG}</p>`);
  });

  it("opens the about section with the founded line, ahead of the model's body", () => {
    const about = bandOf(renderSite(input(full, { claimsContract: 2 })), "about");
    expect(about).toContain(`<p class="band-lead">Founded in 1998. We still work the same few miles of the east side.</p>`);

    const noBody = { ...home, sections: home.sections.map((s) => (s.kind === "about" ? { ...s, body: undefined } : s)) };
    const alone = bandOf(renderSite(input(full, { pages: [noBody], claimsContract: 2 })), "about");
    expect(alone).toContain(`<p class="band-lead">${foundedLine(full)}</p>`);
  });

  it("makes the warranty verbatim the warranty section's body, over anything the model put there", () => {
    const written = { ...home, sections: home.sections.map((s) => (s.kind === "warranty" ? { ...s, body: "Model words." } : s)) };
    const band = bandOf(renderSite(input(full, { pages: [written], claimsContract: 2 })), "warranty");
    expect(band).toContain(`<p class="band-lead">${WARRANTY_FITS}</p>`);
    expect(band).not.toContain("Model words.");
  });

  it("is byte identical to contract 1 for a record with no template-owned fields", () => {
    for (const theme of THEME_IDS) {
      const base = input(bare, { plan: { ...plan, theme }, previewBanner: true });
      expect(renderSite({ ...base, claimsContract: 2 })).toBe(renderSite(base));
    }
  });

  it("adds no section: a page without a trust bar, about or warranty section is unchanged", () => {
    const lean = { ...home, sections: home.sections.filter((s) => s.kind === "hero" || s.kind === "cta") };
    const base = input(full, { pages: [lean] });
    expect(renderSite({ ...base, claimsContract: 2 })).toBe(renderSite(base));
  });

  it("hands the stock band's neighbour test the page as it reads, founded line included", () => {
    const plainAbout = { ...home, sections: home.sections.map((s) => (s.kind === "about" ? { ...s, body: "We work the east side." } : s)) };
    const before = plainAbout.sections.find((s) => s.kind === "about")!;
    expect(claimInSection(before, { ...full, city: undefined, serviceArea: [] })).toBeNull();
    const after = drawTemplates(plainAbout, full).page.sections.find((s) => s.kind === "about")!;
    expect(claimInSection(after, full)).toBe("carries a number");
  });
});

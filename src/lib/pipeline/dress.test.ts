import { beforeEach, describe, expect, it } from "vitest";
import { join } from "node:path";
import { readdirSync } from "node:fs";
import { BusinessFacts, SitePage } from "@/lib/schemas/site";
import { fakeModelProvider, loadFixture } from "@/lib/providers/models/fake";
import { setProviders } from "@/lib/providers";
import { renderSite } from "@/lib/render/html";
import { BANNED_HEADINGS, UNIVERSAL_BANNED_COPY } from "@/lib/industry/packs";
import { generateSite } from "./run";
import { loadFixtureProof } from "./fixture-proof";
import { readingGrade, runQaGate } from "./qa";
import {
  STANDARD_CLOSE_HEADING,
  closeEveryPage,
  composePages,
  neutralReviewsHeading,
  neutralServiceReviews,
  standardClose,
} from "./dress";

/**
 * DRESS page composition: rulings 5 and 8 of the 2026-09-26 audit decisions,
 * proven on the stored vandenberg WRITE output with no re-record.
 */

const ROOFING = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const facts = () => BusinessFacts.parse(loadFixture(ROOFING, "facts.json"));
const proof = () => loadFixtureProof(ROOFING);
const stored = (): SitePage[] =>
  readdirSync(join(ROOFING, "pages")).map((f) => SitePage.parse(loadFixture(ROOFING, `pages/${f}`)));

beforeEach(() => {
  setProviders({
    models: fakeModelProvider(ROOFING),
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
  });
});

describe("ruling 5: every page ends on a close", () => {
  it("appends the standard close to the stored contact page, dialling the confirmed phone", async () => {
    const before = stored().find((p) => p.path === "/contact")!;
    expect(before.sections.some((s) => s.kind === "cta")).toBe(false);

    const result = await generateSite(facts(), { proof: proof() });
    const contact = result.pages.find((p) => p.path === "/contact")!;
    const last = contact.sections.at(-1)!;
    expect(last.kind).toBe("cta");
    expect(last.heading).toBe(STANDARD_CLOSE_HEADING);
    expect(last.actions).toEqual([{ label: "Call (313) 884-0142", href: "tel:+13138840142", kind: "call" }]);
    // What WRITE wrote is kept, in order, ahead of it.
    expect(contact.sections.slice(0, -1)).toEqual(before.sections);
    for (const page of result.pages) expect(page.sections.at(-1)!.kind, page.path).toBe("cta");
    expect(result.qa.findings.filter((f) => f.severity === "blocker")).toEqual([]);
  });

  it("leaves every page that already has a close exactly as WRITE wrote it", async () => {
    const result = await generateSite(facts(), { proof: proof() });
    for (const page of stored()) {
      if (!page.sections.some((s) => s.kind === "cta")) continue;
      const out = result.pages.find((p) => p.path === page.path)!;
      expect(out.sections.filter((s) => s.kind === "cta"), page.path).toEqual(page.sections.filter((s) => s.kind === "cta"));
      expect(out.sections.length, page.path).toBe(page.sections.length);
    }
  });

  it("renders the contact page's close as the accent closing band", async () => {
    const result = await generateSite(facts(), { proof: proof() });
    const html = renderSite({
      facts: facts(),
      plan: result.plan,
      pages: result.pages,
      activePath: "/contact",
      siteUrl: "https://example.test",
      proof: proof(),
    });
    const band = html.match(/<section id="cta" class="band k-cta[^"]*final[^"]*">[\s\S]*?<\/section>/);
    expect(band).not.toBeNull();
    expect(band![0]).toContain(`<h2>${STANDARD_CLOSE_HEADING}</h2>`);
    expect(band![0]).toContain('href="tel:+13138840142"');
  });

  it("appends nothing when the record has no phone to dial, or a number it cannot dial", () => {
    const { phone: _phone, ...rest } = facts();
    const noPhone = BusinessFacts.parse(rest);
    expect(standardClose(noPhone)).toBeNull();
    expect(closeEveryPage(stored(), noPhone)).toEqual(stored());
    expect(standardClose({ ...facts(), phone: "884-0142" })).toBeNull();
    expect(standardClose({ ...facts(), phone: "1 313 884 0142" })!.actions[0]!.href).toBe("tel:+13138840142");
  });

  it("states nothing the gate would refuse: no default heading, no tell, a low grade, the record's number", () => {
    const close = standardClose(facts())!;
    expect(BANNED_HEADINGS).not.toContain(close.heading.toLowerCase());
    for (const phrase of UNIVERSAL_BANNED_COPY) expect(close.heading.toLowerCase()).not.toContain(phrase);
    expect(readingGrade(close.heading)).toBeLessThanOrEqual(7);
    expect(close.heading).not.toContain(String.fromCharCode(8212));
    expect(close.claims).toEqual([]);
    const page = SitePage.parse({ path: "/contact", title: "Contact", metaDescription: "x".repeat(60), sections: [close] });
    // A one-page site is its own home; the methodology rule is about a fuller page set.
    const { methodology: _m, ...plain } = facts();
    expect(runQaGate([page], BusinessFacts.parse(plain)).findings.filter((f) => f.severity === "blocker")).toEqual([]);
  });

  it("gives each page its own copy of the close", () => {
    const bare = stored().map((p) => ({ ...p, sections: p.sections.filter((s) => s.kind !== "cta") }));
    const out = closeEveryPage(bare, facts());
    out[0]!.sections.at(-1)!.actions[0]!.label = "mutated";
    expect(out[1]!.sections.at(-1)!.actions[0]!.label).toBe("Call (313) 884-0142");
  });
});

describe("ruling 8: service-page reviews bands take a neutral heading", () => {
  it("replaces the stored roof-repair band's scoped heading, and nothing else on the page", async () => {
    const before = stored().find((p) => p.path === "/roof-repair")!;
    expect(before.sections.find((s) => s.kind === "reviews")!.heading).toBe("Repairs we did");

    const result = await generateSite(facts(), { proof: proof() });
    const after = result.pages.find((p) => p.path === "/roof-repair")!;
    const band = after.sections.find((s) => s.kind === "reviews")!;
    expect(band.heading).toBe("What customers say");
    expect(band.eyebrow).toBe("Reviews");
    expect(after.sections.map((s) => (s.kind === "reviews" ? { ...s, heading: "", eyebrow: "" } : s))).toEqual(
      before.sections.map((s) => (s.kind === "reviews" ? { ...s, heading: "", eyebrow: "" } : s)),
    );
  });

  it("keeps the home page's reviews heading as written: ruling 8 names service pages", async () => {
    const result = await generateSite(facts(), { proof: proof() });
    const home = result.pages.find((p) => p.path === "/")!;
    const storedHome = stored().find((p) => p.path === "/")!;
    expect(home).toEqual(storedHome);
  });

  it("renders the neutral heading over the site-wide reviews and never the scoped one", async () => {
    const result = await generateSite(facts(), { proof: proof() });
    const html = renderSite({
      facts: facts(),
      plan: result.plan,
      pages: result.pages,
      activePath: "/roof-repair",
      siteUrl: "https://example.test",
      proof: proof(),
    });
    expect(html).toContain("<h2>What customers say</h2>");
    expect(html).not.toContain("Repairs we did");
    // The band still draws the proof feed, reviews about other work included.
    expect(html).toContain("Good work on the gutters");
  });

  it("uses the pack's word for the people who wrote the reviews", () => {
    expect(neutralReviewsHeading("trades_replacement")).toBe("What customers say");
    expect(neutralReviewsHeading("medical_dental")).toBe("What patients say");
    expect(neutralReviewsHeading("professional_b2b")).toBe("What clients say");
    for (const h of ["What customers say", "What patients say", "What clients say"]) {
      expect(BANNED_HEADINGS).not.toContain(h.toLowerCase());
      expect(readingGrade(h)).toBeLessThanOrEqual(7);
    }
  });

  it("leaves an eyebrow absent when WRITE gave none", () => {
    const pages = stored().map((p) =>
      p.path === "/roof-repair"
        ? { ...p, sections: p.sections.map((s) => (s.kind === "reviews" ? { ...s, eyebrow: undefined } : s)) }
        : p,
    );
    const band = neutralServiceReviews(pages, "trades_replacement")
      .find((p) => p.path === "/roof-repair")!
      .sections.find((s) => s.kind === "reviews")!;
    expect(band.eyebrow).toBeUndefined();
    expect(band.heading).toBe("What customers say");
  });

  it("composes both rules and changes the home page's gate metrics not at all", async () => {
    const plan = (await generateSite(facts(), { proof: proof() })).plan;
    const raw = stored();
    const composed = composePages(raw, facts(), plan);
    expect(runQaGate(composed, facts(), plan.pack, proof()).metrics).toEqual(runQaGate(raw, facts(), plan.pack, proof()).metrics);
  });
});

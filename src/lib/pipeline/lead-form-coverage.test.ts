import { describe, expect, it } from "vitest";
import { BusinessFacts, SitePage, SitePlan, type PracticeArea } from "@/lib/schemas/site";
import { LEAD_FORM_INERT_OPEN } from "@/lib/schemas/lead";
import { PACK_IDS, PACKS, leadFormFor, type PackId } from "@/lib/industry/packs";
import { renderSite } from "@/lib/render/html";
import { gateRenderedSite } from "./qa-rendered";

/**
 * Compliance ll4 item 4: before LEADS_REACH_OWNER, every site of every pack
 * with a form carries it on a page the site has, never two on one page. A
 * one-page site has no /contact, so it draws the form in its home page's
 * contact band or its closing cta band (`leadFormGoesHere`). medical_dental
 * draws none (LF4); professional_b2b only for a released practice area.
 *
 * Three site shapes per pack: a multi-page site with a contact page, a
 * one-page site that closes on a cta band, and a one-page site that closes on
 * its contact band (bare-listing's shape: hero, services, contact).
 */

const facts = (practiceArea?: PracticeArea) =>
  BusinessFacts.parse({
    tenantId: "00000000-0000-4000-8000-0000000000e1",
    legalName: "Test Co LLC",
    displayName: "Test Co",
    phone: "(313) 555-0100",
    city: "Warren",
    region: "MI",
    services: [{ name: "Repair" }],
    ...(practiceArea ? { practiceArea } : {}),
  });

const call = { label: "Call (313) 555-0100", href: "tel:+13135550100", kind: "call" as const };

const section = (kind: string, heading: string, withCall = false) => ({ kind, heading, ...(withCall ? { actions: [call] } : {}) });

interface Shape {
  name: string;
  pages: Array<{ path: string; sections: ReturnType<typeof section>[] }>;
}

const SHAPES: Shape[] = [
  {
    name: "multi-page, with a contact page",
    pages: [
      { path: "/", sections: [section("hero", "Repairs in Warren", true), section("services", "What we fix"), section("cta", "Need a repair?", true)] },
      { path: "/repair", sections: [section("hero", "Repair", true), section("faq", "Questions")] },
      { path: "/contact", sections: [section("hero", "Reach us", true), section("contact", "Where we are", true)] },
    ],
  },
  {
    name: "one page, closing on a cta band",
    pages: [{ path: "/", sections: [section("hero", "Repairs in Warren", true), section("services", "What we fix"), section("cta", "Need a repair?", true)] }],
  },
  {
    name: "one page, closing on its contact band (bare-listing's shape)",
    pages: [{ path: "/", sections: [section("hero", "Repairs in Warren", true), section("services", "What we fix"), section("contact", "Where we are", true)] }],
  },
];

function renderShape(pack: PackId, shape: Shape, f: BusinessFacts): { path: string; html: string }[] {
  const plan = SitePlan.parse({
    tone: "plainspoken",
    theme: PACKS[pack].themes[0],
    pack,
    pages: shape.pages.map((p) => ({ path: p.path, title: p.path, navLabel: p.path === "/" ? "Home" : p.path.slice(1), purpose: "Calls", sections: p.sections.map((s) => s.kind) })),
  });
  const pages = shape.pages.map((p) =>
    SitePage.parse({
      path: p.path,
      title: `Test Co ${p.path}`,
      metaDescription: "Repairs in Warren, Michigan, with a written price before any work starts on your home.",
      sections: p.sections,
    }),
  );
  return pages.map((p) => ({ path: p.path, html: renderSite({ facts: f, plan, pages, activePath: p.path, siteUrl: "https://test.example" }) }));
}

const formsOn = (html: string) => html.split(LEAD_FORM_INERT_OPEN).length - 1;

describe("every site of every pack with a form carries it on a page it has (ll4 item 4)", () => {
  const cases = PACK_IDS.flatMap((pack) =>
    SHAPES.map((shape) => ({ pack, shape, area: pack === "professional_b2b" ? ("bookkeeping" as const) : undefined })),
  );

  /*
   * PENDING the designer: the renderer's `leadFormAt` (src/lib/render/html.ts)
   * still draws the contact placement only on /contact. Once it draws where
   * `leadFormGoesHere` says, a one-page site closing on its contact band
   * carries the form, these cases pass, and `it.fails` turns them red: move
   * them into `ready` in that commit. Until then that shape carries no form.
   */
  const pending = (c: (typeof cases)[number]) => c.shape === SHAPES[2] && leadFormFor(c.pack, c.area ? { practiceArea: c.area } : {}) !== null;
  const ready = cases.filter((c) => !pending(c));

  it.fails.each(cases.filter(pending).map((c) => [c.pack, c.shape.name, c] as const))("PENDING designer: %s, %s", (_pack, _shape, { pack, shape, area }) => {
    const rendered = renderShape(pack, shape, facts(area));
    expect(rendered.map((p) => formsOn(p.html)).some((n) => n === 1)).toBe(true);
  });

  it.each(ready.map((c) => [c.pack, c.shape.name, c] as const))("%s, %s", (_pack, _shape, { pack, shape, area }) => {
    const f = facts(area);
    const rendered = renderShape(pack, shape, f);
    const counts = rendered.map((p) => formsOn(p.html));
    const expected = leadFormFor(pack, area ? { practiceArea: area } : {});
    if (expected === null) {
      expect(counts.every((n) => n === 0)).toBe(true);
    } else {
      // At least one page carries the form, and no page carries two.
      expect(counts.some((n) => n === 1), JSON.stringify(counts)).toBe(true);
      expect(counts.every((n) => n <= 1), JSON.stringify(counts)).toBe(true);
    }
    // The rendered gate agrees with what was drawn.
    const formRules = gateRenderedSite(rendered, { siteUrl: "https://test.example", pack, facts: f }).filter((x) => x.rule.startsWith("ADR-0028"));
    expect(formRules).toEqual([]);
  });

  it("LF4: medical_dental and a held professional area draw none on any shape", () => {
    for (const shape of SHAPES) {
      expect(renderShape("medical_dental", shape, facts()).every((p) => formsOn(p.html) === 0)).toBe(true);
      for (const held of ["law", "insurance", "financial_advice"] as const) {
        expect(renderShape("professional_b2b", shape, facts(held)).every((p) => formsOn(p.html) === 0)).toBe(true);
      }
      expect(renderShape("professional_b2b", shape, facts()).every((p) => formsOn(p.html) === 0)).toBe(true);
    }
  });

  it("trades_emergency keeps the call primary: on the home close the call action sits above the form", () => {
    const home = renderShape("trades_emergency", SHAPES[0]!, facts()).find((p) => p.path === "/")!.html;
    const band = home.slice(home.indexOf('class="band k-cta'));
    expect(band.indexOf(LEAD_FORM_INERT_OPEN)).toBeGreaterThan(-1);
    expect(band.indexOf('href="tel:+13135550100"')).toBeGreaterThan(-1);
    expect(band.indexOf('href="tel:+13135550100"')).toBeLessThan(band.indexOf(LEAD_FORM_INERT_OPEN));
  });
});

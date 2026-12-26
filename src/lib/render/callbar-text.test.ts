import { describe, expect, it } from "vitest";
import { INTAKE_TRADES } from "@/app/_lib/intake/schema";
import { ctaFor, PACK_IDS, type PackId } from "@/lib/industry/packs";
import { BusinessFacts, SitePage, SitePlan } from "@/lib/schemas/site";
import { renderSite } from "./html";

/** The call bar's Text link: every trade offered on /start, and only when the number takes texts. */

const base = {
  tenantId: "11111111-1111-4111-8111-111111111111",
  legalName: "Vandenberg Roofing LLC",
  displayName: "Vandenberg Roofing",
  phone: "(313) 884-0142",
  city: "Grosse Pointe Woods",
  region: "MI",
  services: [{ name: "Roof replacement" }],
};

const render = (pack: PackId, facts: Record<string, unknown>) =>
  renderSite({
    facts: BusinessFacts.parse({ ...base, ...facts }),
    plan: SitePlan.parse({
      tone: "plainspoken",
      theme: "ironwood",
      pack,
      pages: [{ path: "/", title: "Home", navLabel: "Home", purpose: "Home", sections: ["hero"] }],
    }),
    pages: [
      SitePage.parse({
        path: "/",
        title: "Home in Grosse Pointe Woods",
        metaDescription: "A local business in Grosse Pointe Woods, Michigan, answering its own phone.",
        sections: [{ kind: "hero", heading: "Here on the east side" }],
      }),
    ],
    activePath: "/",
    siteUrl: "https://example.test",
  });

const TEXT_LINK = '<a href="sms:+13138840142">Text</a>';
const offered = [...new Set(INTAKE_TRADES.map((t) => t.pack))];

describe("call bar Text link", () => {
  it.each(offered)("%s draws it when the number takes texts", (pack) => {
    expect(render(pack, { acceptsTexts: true })).toContain(TEXT_LINK);
  });

  it.each([...PACK_IDS])("%s has no text link when the record does not say so", (pack) => {
    for (const facts of [{}, { acceptsTexts: false }]) expect(render(pack, facts)).not.toMatch(/href="sms/);
  });

  it.each(PACK_IDS.filter((id) => !offered.includes(id as (typeof offered)[number])))("%s, not offered on /start, is unchanged", (pack) => {
    expect(render(pack, { acceptsTexts: true })).not.toMatch(/href="sms/);
  });

  it("leaves the actions the build prompt and quality check read as they were", () => {
    for (const pack of ["trades_replacement", "auto_marine"] as const) {
      for (const acceptsTexts of [true, false]) {
        const cta = ctaFor(pack, BusinessFacts.parse({ ...base, acceptsTexts }));
        expect([...cta.secondary, ...cta.banned]).not.toContain("Text Us");
      }
    }
  });
});

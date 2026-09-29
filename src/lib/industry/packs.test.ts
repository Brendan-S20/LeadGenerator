import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BusinessFacts, SitePlan } from "@/lib/schemas/site";
import { PACK_IDS, PACKS, SECTION_FACTS, ctaFor } from "./packs";
import { unsupportedOffers, type FactsForOffers } from "./offers";

const EMPTY: FactsForOffers = BusinessFacts.parse({
  tenantId: "00000000-0000-4000-8000-00000000ffff",
  legalName: "Test Co",
  displayName: "Test Co",
});

describe("pack CTAs state no offer the record does not carry (INV-9)", () => {
  it("every default label is true of a business we know nothing about", () => {
    for (const id of PACK_IDS) {
      const { primary, secondary } = PACKS[id].cta;
      expect({ id, found: unsupportedOffers([primary, ...secondary].join("\n"), EMPTY) }).toEqual({ id, found: [] });
    }
  });

  it("every offer and gated label is one the offer scan recognizes, so a hard-coded one cannot slip through", () => {
    for (const id of PACK_IDS) {
      const { offer, gated } = PACKS[id].cta;
      for (const label of [...(offer ? [offer.label] : []), ...(gated ?? []).map((g) => g.label)]) {
        expect({ id, label, found: unsupportedOffers(label, EMPTY).length > 0 }).toEqual({ id, label, found: true });
      }
    }
  });

  it("the two packs that used to say free now default to the neutral label and ban the free one", () => {
    expect(ctaFor("trades_replacement", EMPTY).primary).toBe("Get My Estimate");
    expect(ctaFor("trades_replacement", EMPTY).banned).toContain("Get My Free Estimate");
    expect(ctaFor("professional_b2b", EMPTY).primary).toBe("Book a Consultation");
    expect(ctaFor("professional_b2b", EMPTY).banned).toContain("Get a Free Consultation");
  });

  it("uses the free label, with its terms, only when freeOffers carries that kind", () => {
    const withEstimate = { ...EMPTY, freeOffers: [{ kind: "estimate" as const, terms: "  Within the service area.  " }] };
    const cta = ctaFor("trades_replacement", withEstimate);
    expect(cta.primary).toBe("Get My Free Estimate");
    expect(cta.primaryTerms).toBe("Within the service area.");
    expect(cta.banned).not.toContain("Get My Free Estimate");
    // A free estimate does not make a consultation free.
    expect(ctaFor("professional_b2b", withEstimate).primary).toBe("Book a Consultation");
    expect(ctaFor("professional_b2b", { ...EMPTY, freeOffers: [{ kind: "consultation" as const }] }).primaryTerms).toBeUndefined();
  });

  it("offers Text Us only when the record says the number takes texts", () => {
    expect(ctaFor("trades_emergency", EMPTY).secondary).not.toContain("Text Us");
    expect(ctaFor("trades_emergency", EMPTY).banned).toContain("Text Us");
    expect(ctaFor("trades_emergency", { ...EMPTY, acceptsTexts: true }).secondary).toContain("Text Us");
    expect(PACKS.trades_emergency.cta.secondary).not.toContain("Text Us");
  });
});

describe("SECTION_FACTS", () => {
  it("every required section can be written from a field the pack already requires", () => {
    for (const id of PACK_IDS) {
      const p = PACKS[id];
      const required = new Set(p.requiredData.map((r) => r.field));
      for (const kind of p.required) {
        const fields = SECTION_FACTS[kind];
        if (!fields) continue;
        expect({ id, kind, ok: fields.some((f) => required.has(f)) }).toEqual({ id, kind, ok: true });
      }
    }
  });

  it("every recorded fixture plan except the hostile one only plans sections its facts can write", () => {
    const root = join(__dirname, "..", "pipeline", "__fixtures__");
    const slugs = readdirSync(root).filter((s) => s !== "bare-listing" && existsSync(join(root, s, "plan.json")));
    expect(slugs.length).toBeGreaterThan(0);
    for (const slug of slugs) {
      const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(root, slug, "facts.json"), "utf8")) as unknown);
      const plan = SitePlan.parse(JSON.parse(readFileSync(join(root, slug, "plan.json"), "utf8")) as unknown);
      for (const page of plan.pages) {
        for (const kind of page.sections) {
          const fields = SECTION_FACTS[kind];
          if (!fields) continue;
          const ok = fields.some((f) => {
            const v = facts[f];
            return Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null && v !== "";
          });
          expect({ slug, page: page.path, kind, ok }).toEqual({ slug, page: page.path, kind, ok: true });
        }
      }
    }
  });
});

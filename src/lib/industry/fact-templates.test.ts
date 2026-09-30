import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BusinessFacts, SitePlan, SitePage } from "@/lib/schemas/site";
import { renderSite } from "@/lib/render/html";
import {
  TEMPLATE_OWNED_FIELDS,
  TEMPLATE_WORDS,
  WARRANTY_LABEL_MAX,
  establishedCell,
  establishedMark,
  foundedLine,
  isTemplateOwned,
  maskTemplateOwned,
  presentTemplateOwned,
  templatePlacements,
  warrantyBody,
  warrantyCell,
  writeMaskLine,
} from "./fact-templates";

/**
 * ADR-0026. Every template sentence is customer-facing text, pinned here
 * character for character, as consent wordings are. Changing one needs an
 * "Approved:" quote from compliance in docs/03 first.
 */
const base = BusinessFacts.parse({ tenantId: "00000000-0000-4000-8000-00000000fa01", legalName: "Acme Roofing LLC", displayName: "Acme Roofing" });
const withBoth = { ...base, yearFounded: 1998, warranty: "10 year workmanship warranty, transferable once" };

describe("fact templates, pinned (ADR-0026)", () => {
  it("names the template-owned fields", () => {
    expect(TEMPLATE_OWNED_FIELDS).toEqual(["yearFounded", "warranty", "honors"]);
    expect(isTemplateOwned("yearFounded")).toBe(true);
    expect(isTemplateOwned("jobsCompleted")).toBe(false);
  });

  it("pins every fixed word and sentence exactly", () => {
    expect(TEMPLATE_WORDS).toEqual({ established: "Established", est: "Est.", warranty: "Warranty", guarantee: "Guarantee" });
    expect(WARRANTY_LABEL_MAX).toBe(50);
    expect(establishedCell(withBoth)).toEqual({ value: "1998", label: "Established" });
    expect(establishedMark(withBoth)).toBe("Est. 1998");
    expect(foundedLine(withBoth)).toBe("Founded in 1998.");
    expect(warrantyCell(withBoth)).toEqual({ value: "Warranty", label: "10 year workmanship warranty, transferable once" });
    expect(warrantyBody(withBoth)).toBe("10 year workmanship warranty, transferable once");
  });

  it("KK21-G1: a guarantee is labeled Guarantee, never Warranty", () => {
    const guarantee = "Satisfaction guaranteed or we come back free";
    expect(warrantyCell({ ...base, warranty: guarantee })).toEqual({ value: "Guarantee", label: guarantee });
    expect(warrantyCell({ ...base, warranty: "100% GUARANTEE on labor" })?.value).toBe("Guarantee");
    // Both words, or warranty alone, read Warranty.
    expect(warrantyCell({ ...base, warranty: "Guaranteed 10 year warranty" })?.value).toBe("Warranty");
    expect(warrantyCell({ ...base, warranty: "Warranted for 2 years" })?.value).toBe("Warranty");
    // Neither word: the field is still the warranty field.
    expect(warrantyCell({ ...base, warranty: "2 years parts and labor" })?.value).toBe("Warranty");
    expect(templatePlacements({ ...base, warranty: guarantee }).trustBar).toEqual([{ value: "Guarantee", label: guarantee }]);
  });

  it("renders only a present field, and never cuts a warranty to fit the label", () => {
    expect(establishedCell(base)).toBeNull();
    expect(establishedMark(base)).toBeNull();
    expect(foundedLine(base)).toBeNull();
    expect(warrantyCell(base)).toBeNull();
    expect(warrantyBody(base)).toBeNull();
    const fifty = "x".repeat(50);
    expect(warrantyCell({ ...base, warranty: fifty })).toEqual({ value: "Warranty", label: fifty });
    expect(warrantyCell({ ...base, warranty: `${fifty}y` })).toBeNull();
    expect(warrantyBody({ ...base, warranty: `${fifty}y` })).toBe(`${fifty}y`);
    expect(warrantyBody({ ...base, warranty: "   " })).toBeNull();
  });

  it("places the templates as data for the renderer", () => {
    expect(templatePlacements(withBoth)).toEqual({
      proofStrip: { value: "1998", label: "Established" },
      heroMark: "Est. 1998",
      trustBar: [
        { value: "1998", label: "Established" },
        { value: "Warranty", label: "10 year workmanship warranty, transferable once" },
      ],
      aboutFirstLine: "Founded in 1998.",
      warrantySectionBody: "10 year workmanship warranty, transferable once",
    });
    expect(templatePlacements(base)).toEqual({ proofStrip: null, heroMark: null, trustBar: [], aboutFirstLine: null, warrantySectionBody: null });
  });

  it("masks the template-owned fields for WRITE and names the present ones with no values", () => {
    expect(presentTemplateOwned(withBoth)).toEqual(["yearFounded", "warranty"]);
    expect(writeMaskLine(withBoth)).toBe("RENDERED BY THE SITE, DO NOT RESTATE: founding year, warranty");
    expect(writeMaskLine({ ...base, yearFounded: 1998 })).toBe("RENDERED BY THE SITE, DO NOT RESTATE: founding year");
    expect(writeMaskLine(base)).toBeNull();
    const masked = maskTemplateOwned(withBoth);
    expect("yearFounded" in masked).toBe(false);
    expect("warranty" in masked).toBe(false);
    expect(masked.displayName).toBe("Acme Roofing");
    expect(JSON.stringify(masked)).not.toMatch(/1998|workmanship/);
  });

  it("matches the words the renderer draws today, so moving them changes no byte", () => {
    const dir = join(__dirname, "..", "pipeline", "__fixtures__", "vandenberg-roofing");
    const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(dir, "facts.json"), "utf8")));
    const plan = SitePlan.parse(JSON.parse(readFileSync(join(dir, "plan.json"), "utf8")));
    const home = SitePage.parse(JSON.parse(readFileSync(join(dir, "pages", "home.json"), "utf8")));
    const html = renderSite({ facts, plan, pages: [home], activePath: "/", siteUrl: "https://vandenberg-roofing.example.test" });
    expect(html).toContain(`<span class="hm-est">${establishedMark(facts)}</span>`);
    const cell = establishedCell(facts)!;
    expect(html).toContain(`<span class="ps-v">${cell.value}</span><span class="ps-l">${cell.label}</span>`);
  });
});

import { describe, expect, it } from "vitest";
import * as lead from "./lead";
import {
  LEAD_BASE_FIELDS,
  LEAD_EXTRA_FIELDS,
  LEAD_FIELD_KEYS,
  LEAD_FIELD_SPECS,
  LEAD_INTAKE_HELD_AREAS,
  leadFormDeclProblem,
  leadFormGoesHere,
  resolveLeadForm,
} from "./lead";
import * as platform from "@/app/_lib/leads/contract";
import { PACK_IDS, PACKS, ctaFor, leadFormFor } from "@/lib/industry/packs";
import { unsupportedOffers } from "@/lib/industry/offers";
import { BusinessFacts, PRACTICE_AREAS, SitePage, SitePlan } from "./site";

/**
 * ADR-0028 decision 1 and compliance ruling ll1 (LF4, LF9): one form per
 * pack, fields from a closed union, never model-chosen, no rating or feedback
 * field ever (INV-4).
 */
describe("lead form fields (ADR-0028)", () => {
  it("is a closed union: name, phone, email, message, and the two extras", () => {
    expect(LEAD_FIELD_KEYS).toEqual(["name", "phone", "email", "message", "town_or_zip", "vehicle"]);
    expect(LEAD_BASE_FIELDS).toEqual(["name", "phone", "email", "message"]);
    expect(LEAD_EXTRA_FIELDS).toEqual(["town_or_zip", "vehicle"]);
  });

  it("INV-4: no rating, satisfaction, feedback or review field, by key or by label, ever", () => {
    const tell = /rat(?:e|ing)|satisf|feedback|review|star|score|nps|recommend|experience|happy/i;
    for (const key of LEAD_FIELD_KEYS) {
      expect(key).not.toMatch(tell);
      expect(LEAD_FIELD_SPECS[key].labelStem).not.toMatch(tell);
    }
  });

  it("name and phone are required; email, the request and the extras are optional; the request takes 1000 characters", () => {
    for (const key of LEAD_FIELD_KEYS) expect({ key, required: LEAD_FIELD_SPECS[key].required }).toEqual({ key, required: key === "name" || key === "phone" });
    expect(LEAD_FIELD_SPECS.message).toMatchObject({ labelStem: "What do you need?", maxLength: 1000, control: "textarea" });
    expect(LEAD_FIELD_SPECS.town_or_zip.labelStem).toBe("Town or ZIP");
    expect(LEAD_FIELD_SPECS.vehicle.labelStem).toBe("Year, make and model");
  });

  it("refuses a declaration ADR-0028 does not allow", () => {
    const ok = { fields: [...LEAD_BASE_FIELDS, "vehicle"] as const, placements: ["contact"] as const, button: "Send Request" };
    expect(leadFormDeclProblem(ok)).toBeNull();
    expect(leadFormDeclProblem({ ...ok, fields: ["name", "phone"] })).not.toBeNull();
    expect(leadFormDeclProblem({ ...ok, fields: [...LEAD_BASE_FIELDS, "vehicle", "town_or_zip"] })).not.toBeNull();
    expect(leadFormDeclProblem({ ...ok, fields: [...LEAD_BASE_FIELDS, "email"] })).not.toBeNull();
    expect(leadFormDeclProblem({ ...ok, button: "Submit" })).not.toBeNull();
    expect(leadFormDeclProblem({ ...ok, placements: [] })).not.toBeNull();
    expect(() => resolveLeadForm({ ...ok, fields: ["phone", "name", "email", "message"] })).toThrow(/ADR-0028/);
  });

  it("is the same contract the platform already serves under, value for value", () => {
    for (const name of ["LEAD_PATH", "LEAD_TOKEN_FIELD", "LEAD_HONEYPOT_FIELD", "LEAD_FIELD_KEYS", "LEAD_FORM_INERT_OPEN"] as const) {
      expect({ name, value: lead[name] }).toEqual({ name, value: platform[name] });
    }
    expect(lead.LEAD_TOKEN_SHAPE.source).toBe(platform.LEAD_TOKEN_SHAPE.source);
    expect([...lead.LEAD_REQUIRED_FIELDS]).toEqual([...platform.REQUIRED_LEAD_FIELDS]);
    expect([...lead.LEAD_EXTRA_FIELDS]).toEqual([...platform.EXTRA_LEAD_FIELDS]);
    const token = `${"1".repeat(13)}.${"a".repeat(43)}`;
    expect(lead.liveLeadFormOpen(token)).toBe(platform.liveLeadFormOpen(token));
  });
});

describe("leadForm per pack (ADR-0028 decision 1)", () => {
  it("every pack draws the four base fields plus at most one extra; trades take Town or ZIP, auto_marine the vehicle", () => {
    const fields = Object.fromEntries(PACK_IDS.map((id) => [id, PACKS[id].leadForm?.fields ?? null]));
    expect(fields).toEqual({
      trades_emergency: [...LEAD_BASE_FIELDS, "town_or_zip"],
      trades_replacement: [...LEAD_BASE_FIELDS, "town_or_zip"],
      showroom_retail: [...LEAD_BASE_FIELDS],
      auto_marine: [...LEAD_BASE_FIELDS, "vehicle"],
      professional_b2b: [...LEAD_BASE_FIELDS],
      medical_dental: null,
      // Issue #176: custom order intake is #178, with its own form and review.
      apparel_print: null,
    });
    for (const id of PACK_IDS) {
      const decl = PACKS[id].leadForm;
      if (decl) expect({ id, problem: leadFormDeclProblem(decl) }).toEqual({ id, problem: null });
    }
  });

  it("the contact page and the home close on every pack with a form, trades_emergency included (ll4 item 4)", () => {
    for (const id of PACK_IDS) {
      const decl = PACKS[id].leadForm;
      if (!decl) continue;
      expect({ id, placements: decl.placements }).toEqual({ id, placements: ["contact", "home_close"] });
    }
  });

  it("leadFormGoesHere: the contact page's contact band, or the home page's when the site has no contact page, and the home close", () => {
    const form = { placements: ["contact", "home_close"] as const };
    const multi = ["/", "/roof-repair", "/contact"];
    const single = ["/"];
    const at = (path: string, sectionKind: string, isLastSection = false) => ({ path, sectionKind, isLastSection });
    expect(leadFormGoesHere(form, multi, at("/contact", "contact"))).toBe(true);
    expect(leadFormGoesHere(form, multi, at("/contact", "showroom"))).toBe(true);
    expect(leadFormGoesHere(form, multi, at("/contact", "hero"))).toBe(false);
    // A site with a contact page draws no form in the home page's contact band.
    expect(leadFormGoesHere(form, multi, at("/", "contact", true))).toBe(false);
    // A one-page site draws it in the home page's contact band.
    expect(leadFormGoesHere(form, single, at("/", "contact", true))).toBe(true);
    expect(leadFormGoesHere(form, single, at("/", "office"))).toBe(true);
    // The home close: the home page's last section, a cta band.
    expect(leadFormGoesHere(form, multi, at("/", "cta", true))).toBe(true);
    expect(leadFormGoesHere(form, multi, at("/", "cta", false))).toBe(false);
    expect(leadFormGoesHere(form, multi, at("/roof-repair", "cta", true))).toBe(false);
    expect(leadFormGoesHere({ placements: ["contact"] }, multi, at("/", "cta", true))).toBe(false);
    expect(leadFormGoesHere({ placements: ["home_close"] }, single, at("/", "contact", true))).toBe(false);
  });

  it("LF4: medical_dental has no form, in any state", () => {
    expect(PACKS.medical_dental.leadForm).toBeNull();
    for (const area of [undefined, ...PRACTICE_AREAS]) expect(leadFormFor("medical_dental", area ? { practiceArea: area } : {})).toBeNull();
  });

  it("LF4: professional_b2b intake waits for law, insurance and financial advice, and fails closed with no area", () => {
    expect(LEAD_INTAKE_HELD_AREAS).toEqual(["law", "insurance", "financial_advice"]);
    expect(leadFormFor("professional_b2b")).toBeNull();
    for (const area of PRACTICE_AREAS) {
      const held = (LEAD_INTAKE_HELD_AREAS as readonly string[]).includes(area);
      expect({ area, form: leadFormFor("professional_b2b", { practiceArea: area }) !== null }).toEqual({ area, form: !held });
    }
  });

  it("the button is never Submit, passes every pack's CTA bans, and offers nothing (LF9)", () => {
    const facts = BusinessFacts.parse({ tenantId: "00000000-0000-4000-8000-0000000000d1", legalName: "Test Co", displayName: "Test Co" });
    for (const id of PACK_IDS) {
      const decl = PACKS[id].leadForm;
      if (!decl) continue;
      expect(decl.button).not.toMatch(/submit/i);
      expect(ctaFor(id, facts).banned.map((b) => b.toLowerCase())).not.toContain(decl.button.toLowerCase());
      expect(unsupportedOffers(decl.button, facts)).toEqual([]);
    }
  });

  it("ADR-0007: the model can choose nothing here, because no plan or page field carries a form", () => {
    for (const schema of [SitePlan, SitePage]) expect(JSON.stringify(Object.keys(schema.shape))).not.toMatch(/lead|form/i);
  });
});

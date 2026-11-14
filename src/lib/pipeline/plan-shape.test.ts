import { describe, expect, it } from "vitest";
import { SitePlan } from "@/lib/schemas/site";
import { normalizePlanShape, packLine, planSchemaFor } from "./plan-shape";
import { CORRECTED_PLAN_REPLY, FAILING_PLAN_ISSUE_PATHS, FAILING_PLAN_REPLY_V3 } from "./plan-shape.fixtures";

const issuePaths = (raw: unknown): string[] => {
  const result = SitePlan.safeParse(raw);
  return result.success ? [] : result.error.issues.map((i) => i.path.join("."));
};

describe("the reconstructed production reply (CR #66)", () => {
  it("reproduces exactly the ten issues both production runs recorded", () => {
    expect(issuePaths(FAILING_PLAN_REPLY_V3).sort()).toEqual([...FAILING_PLAN_ISSUE_PATHS].sort());
  });

  it("normalizing repairs the five section objects and nothing else: tone, theme, pack, path and navLabel are not invented", () => {
    const normalized = normalizePlanShape(FAILING_PLAN_REPLY_V3) as { pages: Array<{ sections: unknown[] }> };
    expect(normalized.pages[0]!.sections).toEqual(["hero", "trust_bar", "services", "faq", "cta"]);
    expect(issuePaths(normalized).sort()).toEqual(["pack", "pages.0.navLabel", "pages.0.path", "theme", "tone"]);
    expect(normalized).not.toHaveProperty("tone");
    expect(normalized).not.toHaveProperty("theme");
    expect(normalized).not.toHaveProperty("pack");
  });

  it("the corrected reply parses", () => {
    expect(SitePlan.parse(normalizePlanShape(CORRECTED_PLAN_REPLY))).toEqual(CORRECTED_PLAN_REPLY);
  });
});

describe("normalizePlanShape maps only what is unambiguously the same", () => {
  const plan = (sections: unknown[], page: Record<string, unknown> = {}) => ({
    ...CORRECTED_PLAN_REPLY,
    pages: [{ ...CORRECTED_PLAN_REPLY.pages[0], sections, ...page }],
  });
  const sectionsOf = (raw: unknown) => (normalizePlanShape(raw) as { pages: Array<{ sections: unknown[] }> }).pages[0]!.sections;

  it("reads a section's kind from `kind` or `type`", () => {
    expect(sectionsOf(plan([{ kind: "hero" }, { type: "faq" }, { kind: "cta", type: "cta" }]))).toEqual(["hero", "faq", "cta"]);
  });

  it("leaves an object alone when its kind and type disagree, name no valid kind, or name none", () => {
    const odd = [{ kind: "hero", type: "faq" }, { type: "testimonials" }, { heading: "Hi" }, { kind: 3 }];
    expect(sectionsOf(plan(odd))).toEqual(odd);
    expect(SitePlan.safeParse(normalizePlanShape(plan(odd))).success).toBe(false);
  });

  it("reads nav_label as navLabel only when navLabel is absent", () => {
    const { navLabel: _drop, ...noNav } = CORRECTED_PLAN_REPLY.pages[0];
    const snake = { ...CORRECTED_PLAN_REPLY, pages: [{ ...noNav, nav_label: "Start" }] };
    expect((normalizePlanShape(snake) as typeof CORRECTED_PLAN_REPLY).pages[0]!.navLabel).toBe("Start");
    const both = plan(["hero"], { nav_label: "Other" });
    expect((normalizePlanShape(both) as typeof CORRECTED_PLAN_REPLY).pages[0]!.navLabel).toBe("Home");
  });

  it("returns a valid plan unchanged, so the fixture and handoff channels parse as before", () => {
    expect(normalizePlanShape(CORRECTED_PLAN_REPLY)).toEqual(CORRECTED_PLAN_REPLY);
  });

  it("passes non-plans through", () => {
    for (const raw of [null, "x", 3, [], { pages: "no" }]) expect(normalizePlanShape(raw)).toBe(raw);
  });
});

describe("the pack comes from the tenant record, never a default", () => {
  it("with a vertical, only that pack parses", () => {
    const schema = planSchemaFor("trades_replacement");
    expect(schema.parse(CORRECTED_PLAN_REPLY).pack).toBe("trades_replacement");
    const other = { ...CORRECTED_PLAN_REPLY, pack: "medical_dental" };
    expect(schema.safeParse(other).success).toBe(false);
    expect(schema.safeParse({ ...CORRECTED_PLAN_REPLY, pack: undefined }).success).toBe(false);
  });

  it("without one, any pack parses and a missing pack still fails", () => {
    expect(planSchemaFor().safeParse({ ...CORRECTED_PLAN_REPLY, pack: "medical_dental" }).success).toBe(true);
    expect(planSchemaFor().safeParse({ ...CORRECTED_PLAN_REPLY, pack: undefined }).success).toBe(false);
  });

  it("the prompt line names the pack", () => {
    expect(packLine("trades_replacement")).toContain('Set "pack" to exactly "trades_replacement"');
  });
});

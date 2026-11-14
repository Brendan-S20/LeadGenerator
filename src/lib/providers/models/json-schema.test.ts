import { describe, expect, it } from "vitest";
import { SitePage, SitePlan } from "@/lib/schemas/site";
import { planSchemaFor } from "@/lib/pipeline/plan-shape";
import { toJsonSchema, toStructuredOutputSchema } from "./json-schema";

const UNSUPPORTED = ["minLength", "maxLength", "pattern", "minimum", "maximum", "multipleOf", "maxItems", "default", "not"];

/** Every object node in a JSON Schema, and every key used anywhere. */
function walk(node: unknown, objects: Array<Record<string, unknown>> = [], keys = new Set<string>()) {
  if (Array.isArray(node)) node.forEach((n) => walk(n, objects, keys));
  else if (typeof node === "object" && node !== null) {
    const rec = node as Record<string, unknown>;
    if (rec.type === "object") objects.push(rec);
    for (const [k, v] of Object.entries(rec)) {
      if (k !== "properties") keys.add(k);
      walk(v, objects, keys);
    }
  }
  return { objects, keys };
}

describe("toStructuredOutputSchema: what structured outputs accepts", () => {
  for (const [name, schema] of [
    ["SitePlan", SitePlan],
    ["SitePlan pinned to trades_replacement", planSchemaFor("trades_replacement")],
    ["SitePage", SitePage],
  ] as const) {
    it(`${name}: representable, every object closed, no unsupported keyword`, () => {
      const out = toStructuredOutputSchema(toJsonSchema(schema));
      expect(out).not.toBeNull();
      const { objects, keys } = walk(out);
      expect(objects.length).toBeGreaterThan(0);
      for (const o of objects) expect(o.additionalProperties).toBe(false);
      for (const k of UNSUPPORTED) expect(keys.has(k), k).toBe(false);
      // minItems survives only as 0 or 1.
      JSON.stringify(out, (k, v) => {
        if (k === "minItems") expect(v).toBeLessThanOrEqual(1);
        return v;
      });
    });
  }

  it("keeps the enums the model must pick from, and the pinned pack alone", () => {
    const plan = toStructuredOutputSchema(toJsonSchema(planSchemaFor("trades_replacement"))) as { properties: Record<string, { enum?: string[] }>; required: string[] };
    expect(plan.properties.pack!.enum).toEqual(["trades_replacement"]);
    expect(plan.properties.tone!.enum).toEqual(["plainspoken", "established", "premium", "technical"]);
    expect(plan.required).toEqual(expect.arrayContaining(["tone", "theme", "pack", "pages"]));
  });

  it("leaves out the retired Section.reviews field, which the zod parse requires to be absent", () => {
    const page = toStructuredOutputSchema(toJsonSchema(SitePage)) as { properties: { sections: { items: { properties: Record<string, unknown>; required?: string[] } } } };
    expect(page.properties.sections.items.properties).not.toHaveProperty("reviews");
    expect(page.properties.sections.items.required ?? []).not.toContain("reviews");
  });

  it("returns null for what it cannot express, so the provider uses another shape", () => {
    expect(toStructuredOutputSchema({ type: "object", additionalProperties: { type: "string" } })).toBeNull();
    expect(toStructuredOutputSchema({ type: "object", properties: { any: {} } })).toBeNull();
  });
});

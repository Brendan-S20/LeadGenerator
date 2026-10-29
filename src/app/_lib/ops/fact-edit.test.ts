import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BusinessFacts } from "@/lib/schemas/site";
import { FACT_EDIT_FIELDS, OWNER_ONLY_EDIT_FIELDS, PUBLIC_EDIT_FIELDS } from "@/lib/providers/db/fact-edits";
import { CONFIRMABLE_FACT_KEYS } from "@/app/_lib/sites/attestations";
import { ROUTING_ONLY_FACT_KEYS } from "@/lib/schemas/site";
import { editableFields, formatField, normalizeSubmitted, parseField, planFactEdit } from "./fact-edit";
import { placements } from "./fact-edit-view";
import type { FactEditRow } from "@/lib/providers/db/types";

const FACTS = BusinessFacts.parse(
  JSON.parse(readFileSync(join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing/facts.json"), "utf8")) as unknown,
);

/** The form as drawn, every field untouched, as a browser would send it back. */
function untouched(stage: "pre_claim" | "post_claim"): Record<string, string> {
  return Object.fromEntries(editableFields(stage).map((f) => [f, formatField(FACTS, f).replace(/\n/g, "\r\n")]));
}

describe("the editable fields", () => {
  it("are confirmable facts, never identity, routing-only or a Google field", () => {
    for (const f of FACT_EDIT_FIELDS) expect(CONFIRMABLE_FACT_KEYS as readonly string[]).toContain(f);
    for (const f of ["displayName", "legalName", "practiceArea", "gallery", "people", ...ROUTING_ONLY_FACT_KEYS]) {
      expect(FACT_EDIT_FIELDS as readonly string[]).not.toContain(f);
    }
  });

  it("proof claims open only after a claim", () => {
    expect(editableFields("pre_claim")).toEqual(PUBLIC_EDIT_FIELDS);
    for (const f of OWNER_ONLY_EDIT_FIELDS) expect(editableFields("pre_claim") as readonly string[]).not.toContain(f);
    expect(editableFields("post_claim")).toEqual(FACT_EDIT_FIELDS);
  });
});

describe("the form round trip", () => {
  it("an untouched form is no change, at both stages, line endings and all", () => {
    expect(planFactEdit(FACTS, "pre_claim", untouched("pre_claim"))).toEqual({ ok: false, reason: "no_change" });
    expect(planFactEdit(FACTS, "post_claim", untouched("post_claim"))).toEqual({ ok: false, reason: "no_change" });
  });

  it("names only the fields whose text changed", () => {
    const form = { ...untouched("pre_claim"), phone: "(313) 555-0100", serviceArea: `${formatField(FACTS, "serviceArea")}\nGrosse Pointe Park` };
    const plan = planFactEdit(FACTS, "pre_claim", form);
    expect(plan.ok && plan.plan.fields).toEqual(["phone", "serviceArea"]);
    expect(plan.ok && plan.plan.next.serviceArea.at(-1)).toBe("Grosse Pointe Park");
    expect(plan.ok && plan.plan.before !== plan.plan.after).toBe(true);
  });

  it("hours keep a time with a colon in it", () => {
    expect(normalizeSubmitted("hours", "mon :  7:00-17:00 \r\n\r\n sun:closed")).toBe("mon: 7:00-17:00\nsun: closed");
    expect(parseField("hours", "mon: 7:00-17:00\nsun: closed")).toEqual({ ok: true, value: { mon: "7:00-17:00", sun: "closed" } });
    expect(parseField("hours", "mon: 8\nmon: 9")).toEqual({ ok: false });
  });

  it("clearing an optional fact removes it, and clearing a list empties it", () => {
    const plan = planFactEdit(FACTS, "pre_claim", { email: "", serviceArea: "" });
    expect(plan.ok && "email" in plan.plan.next).toBe(false);
    expect(plan.ok && plan.plan.next.serviceArea).toEqual([]);
  });

  it("refuses a bad phone, a bad year, a bad email and an owner-only fact before a claim", () => {
    expect(planFactEdit(FACTS, "pre_claim", { phone: "ask for Joe" })).toEqual({ ok: false, reason: "invalid_value" });
    expect(planFactEdit(FACTS, "pre_claim", { yearFounded: "1890s" })).toEqual({ ok: false, reason: "invalid_value" });
    expect(planFactEdit(FACTS, "pre_claim", { email: "not an email" })).toEqual({ ok: false, reason: "invalid_value" });
    expect(planFactEdit(FACTS, "pre_claim", { warranty: "Lifetime" })).toEqual({ ok: false, reason: "field_not_editable" });
    expect(planFactEdit(FACTS, "post_claim", { warranty: "Ten years on labor" }).ok).toBe(true);
  });

  it("caps a line and the number of lines", () => {
    expect(parseField("serviceArea", "x".repeat(301))).toEqual({ ok: false });
    expect(parseField("serviceArea", Array.from({ length: 41 }, (_, i) => `Town ${i}`).join("\n"))).toEqual({ ok: false });
  });
});

describe("where each edit sits in the record", () => {
  const edit = (id: string, before: string, after: string) => ({ id, factsBefore: before, factsAfter: after }) as FactEditRow;
  it("current, replaced by a later edit, or never reached", () => {
    const a = "a".repeat(64);
    const b = "b".repeat(64);
    const c = "c".repeat(64);
    // Newest first: b to c is current, a to b was replaced, a stray to a was never built on.
    expect(placements([edit("3", b, c), edit("2", a, b), edit("1", c, "d".repeat(64))], c)).toEqual(["current", "replaced", "not_in_record"]);
  });
});

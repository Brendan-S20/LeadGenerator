import { describe, expect, it } from "vitest";
import { CONFIRM_FIELDS, type FactKey } from "./fields";
import { ConfirmedFactsRecordSchema, processConfirmSubmission, type RawFieldSubmission } from "./record";
import type { IdentitySuggestion } from "./places-port";

// This fixture exercises processConfirmSubmission's provenance and matching
// logic, which is field-agnostic (it does not consult ADOPTABLE_KEYS), so it
// includes a `city` value even though the real adapter never actually shows
// one for adoption; that scenario is covered separately by
// places-port.test.ts against the real fake provider.
const suggestion: IdentitySuggestion = {
  placeId: "p1",
  label: "Iron Creek Plumbing, Ferndale MI",
  fields: {
    displayName: "Iron Creek Plumbing",
    city: "Ferndale",
    region: "MI",
    postalCode: "48220",
    phone: "(248) 555-0142",
  },
  addressLine: "123 Main St, Ferndale, MI 48220",
  attribution: { requiredMark: "Google Maps", sampleDataNotice: null },
};

/** Builds a full, valid field set, then lets a test override a few keys. */
function fieldsWith(overrides: Partial<Record<FactKey, { value: string; adopted?: boolean }>>) {
  const base: Record<FactKey, { value: string; adopted?: boolean }> = {
    displayName: { value: "Iron Creek Plumbing LLC" },
    legalName: { value: "" },
    street: { value: "123 Main St" },
    city: { value: "Ferndale" },
    region: { value: "MI" },
    postalCode: { value: "48220" },
    phone: { value: "" },
    email: { value: "" },
    description: { value: "" },
  };
  const merged = { ...base, ...overrides };
  return CONFIRM_FIELDS.map((f): RawFieldSubmission => {
    const entry = merged[f.key];
    return { key: f.key, value: entry.value, adopted: entry.adopted ?? false };
  });
}

describe("processConfirmSubmission", () => {
  it("refuses without the attestation", async () => {
    const result = await processConfirmSubmission(
      { placeId: null, attested: false, fields: fieldsWith({}) },
      null,
    );
    expect(result).toEqual({ ok: false, reason: "not_attested" });
  });

  it("refuses when nothing was typed and nothing was adopted", async () => {
    const empty = CONFIRM_FIELDS.map((f): RawFieldSubmission => ({ key: f.key, value: "", adopted: false }));
    const result = await processConfirmSubmission({ placeId: null, attested: true, fields: empty }, null);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("no_values");
  });

  it("refuses when a required field is missing, even with other fields filled", async () => {
    const fields = fieldsWith({ displayName: { value: "" } });
    const result = await processConfirmSubmission({ placeId: null, attested: true, fields }, null);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("missing_required");
      expect(result.detail).toContain("displayName");
    }
  });

  it("accepts a fully typed submission with no suggestion at all", async () => {
    const result = await processConfirmSubmission(
      { placeId: null, attested: true, fields: fieldsWith({}) },
      null,
      { now: new Date("2026-09-21T10:00:00Z"), id: () => "rec-1" },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.record.placeId).toBeNull();
    expect(result.record.facts.displayName).toBe("Iron Creek Plumbing LLC");
    for (const a of result.record.attestations) {
      expect(a.provenance).toBe("typed");
      expect(a.suggestionMatch).toBe("no_suggestion_shown");
    }
    expect(ConfirmedFactsRecordSchema.safeParse(result.record).success).toBe(true);
  });

  it("records adopted provenance only for the field the customer clicked adopt on", async () => {
    const fields = fieldsWith({
      displayName: { value: "Iron Creek Plumbing", adopted: true },
      phone: { value: "(248) 555-0142", adopted: true },
    });
    const result = await processConfirmSubmission({ placeId: "p1", attested: true, fields }, suggestion, {
      now: new Date("2026-09-21T10:00:00Z"),
      id: () => "rec-2",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const byField = Object.fromEntries(result.record.attestations.map((a) => [a.field, a]));
    expect(byField.displayName?.provenance).toBe("adopted_from_suggestion");
    expect(byField.displayName?.suggestionMatch).toBe("matched");
    expect(byField.phone?.provenance).toBe("adopted_from_suggestion");
    expect(byField.street?.provenance).toBe("typed");
    expect(byField.city?.provenance).toBe("typed");
    // City was typed, not adopted, even though it happens to match the
    // suggestion: provenance and match outcome are independent.
    expect(byField.city?.suggestionMatch).toBe("matched");
  });

  it("the produced JSON never carries a suggested value, only the coarse enum", async () => {
    const fields = fieldsWith({ displayName: { value: "A Totally Different Name" } });
    const result = await processConfirmSubmission({ placeId: "p1", attested: true, fields }, suggestion, {
      id: () => "rec-3",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const json = JSON.stringify(result.record);
    expect(json).not.toContain("Iron Creek Plumbing");
    const byField = Object.fromEntries(result.record.attestations.map((a) => [a.field, a]));
    expect(byField.displayName?.suggestionMatch).toBe("differed");
    for (const a of result.record.attestations) {
      expect(Object.keys(a)).not.toContain("suggestedValue");
      expect(Object.keys(a)).not.toContain("diff");
      expect(Object.keys(a)).not.toContain("distance");
      expect(Object.keys(a)).not.toContain("similarity");
    }
  });

  it("validates against ConfirmedFactsRecordSchema and rejects a hand-tampered record", async () => {
    const result = await processConfirmSubmission(
      { placeId: null, attested: true, fields: fieldsWith({}) },
      null,
      { id: () => "rec-4" },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const tampered = { ...result.record, attestations: [] };
    expect(ConfirmedFactsRecordSchema.safeParse(tampered).success).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { ATTESTATION_WORDING, buildAttestation, matchOutcome, sha256Hex } from "./attestation";
import type { IdentitySuggestion } from "./places-port";

const suggestion: IdentitySuggestion = {
  placeId: "p1",
  label: "Iron Creek Plumbing, Ferndale MI",
  fields: { displayName: "Iron Creek Plumbing" },
  addressLine: "123 Main St, Ferndale, MI 48220",
  attribution: { requiredMark: "Google Maps", sampleDataNotice: null },
};

describe("sha256Hex", () => {
  it("is deterministic and produces a 64-char lowercase hex digest", async () => {
    const a = await sha256Hex("Iron Creek Plumbing");
    const b = await sha256Hex("Iron Creek Plumbing");
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it("different input hashes differently", async () => {
    expect(await sha256Hex("Iron Creek Plumbing")).not.toBe(await sha256Hex("Iron Creek LLC"));
  });
});

describe("matchOutcome", () => {
  it("is no_suggestion_shown when nothing was suggested for the field", () => {
    expect(matchOutcome("Anything", undefined)).toBe("no_suggestion_shown");
  });

  it("is matched when equal ignoring case and whitespace", () => {
    expect(matchOutcome("  iron creek   plumbing ", "Iron Creek Plumbing")).toBe("matched");
  });

  it("is differed otherwise", () => {
    expect(matchOutcome("Iron Creek Plumbing LLC", "Iron Creek Plumbing")).toBe("differed");
  });
});

describe("buildAttestation", () => {
  it("records provenance, match outcome, wording and a confirmed-value hash, never the suggested value", async () => {
    const a = await buildAttestation({
      field: "displayName",
      confirmedValue: "Iron Creek Plumbing LLC",
      provenance: "typed",
      suggestion,
      now: new Date("2026-09-21T12:00:00Z"),
    });
    expect(a.field).toBe("displayName");
    expect(a.provenance).toBe("typed");
    expect(a.suggestionShown).toBe(true);
    expect(a.suggestionMatch).toBe("differed");
    expect(a.attestationWording).toBe(ATTESTATION_WORDING);
    expect(a.timestamp).toBe("2026-09-21T12:00:00.000Z");
    expect(a.confirmedValueSha256).toBe(await sha256Hex("Iron Creek Plumbing LLC"));

    const json = JSON.stringify(a);
    // The coarse enum only. No key or value on this record may carry the
    // suggested string itself, an edit distance, or any finer signal.
    expect(json).not.toContain("Iron Creek Plumbing\"");
    expect(Object.keys(a).sort()).toEqual(
      [
        "actor",
        "attestationWording",
        "confirmedValueSha256",
        "field",
        "provenance",
        "suggestionMatch",
        "suggestionShown",
        "timestamp",
      ].sort(),
    );
  });

  it("is no_suggestion_shown for a field the suggestion never carried", async () => {
    const a = await buildAttestation({
      field: "phone",
      confirmedValue: "555-1212",
      provenance: "typed",
      suggestion,
    });
    expect(a.suggestionShown).toBe(false);
    expect(a.suggestionMatch).toBe("no_suggestion_shown");
  });

  it("is no_suggestion_shown with no suggestion at all", async () => {
    const a = await buildAttestation({
      field: "displayName",
      confirmedValue: "Iron Creek Plumbing",
      provenance: "typed",
      suggestion: null,
    });
    expect(a.suggestionShown).toBe(false);
    expect(a.suggestionMatch).toBe("no_suggestion_shown");
  });

  it("provenance is adopted_from_suggestion only when the caller says so, independent of value equality", async () => {
    const typedButIdentical = await buildAttestation({
      field: "displayName",
      confirmedValue: "Iron Creek Plumbing",
      provenance: "typed",
      suggestion,
    });
    expect(typedButIdentical.provenance).toBe("typed");
    expect(typedButIdentical.suggestionMatch).toBe("matched");

    const adopted = await buildAttestation({
      field: "displayName",
      confirmedValue: "Iron Creek Plumbing",
      provenance: "adopted_from_suggestion",
      suggestion,
    });
    expect(adopted.provenance).toBe("adopted_from_suggestion");
  });
});

import { describe, expect, it } from "vitest";
import {
  createSuggestion,
  isFakeSuggestion,
  isPlaceSuggestion,
  placeIdOf,
  type PlaceSuggestion,
} from "./suggestion";

function realSuggestion(): PlaceSuggestion {
  return createSuggestion({
    placeId: "ChIJ_fake_example_id_1234567890",
    origin: "google_places",
    displayName: "Woodward Plumbing & Drain",
    formattedAddress: "411 S Main St, Royal Oak, MI 48067",
    nationalPhoneNumber: "(248) 555-0142",
    websiteUri: "https://example.com",
    businessStatus: "OPERATIONAL",
    types: ["plumber"],
    providerCredits: [{ name: "Acme Data Co", uri: "https://acme.example" }],
  });
}

function fakeSuggestion(): PlaceSuggestion {
  return createSuggestion({
    placeId: "fake_place_example",
    origin: "fake",
    displayName: "Sample Trade Co",
  });
}

describe("createSuggestion / placeIdOf", () => {
  it("round-trips the place id through placeIdOf and nothing else", () => {
    const s = realSuggestion();
    expect(placeIdOf(s)).toBe("ChIJ_fake_example_id_1234567890");
    // No enumerable own key spells "placeId" or "place_id": the value is
    // reachable only through the module-private symbol and placeIdOf.
    expect(Object.keys(s)).not.toContain("placeId");
    expect(Object.keys(s)).not.toContain("place_id");
  });

  it("wraps readable fields in ShownText rather than plain strings", () => {
    const s = realSuggestion();
    expect(s.displayName.text).toBe("Woodward Plumbing & Drain");
    expect(s.formattedAddress?.text).toBe("411 S Main St, Royal Oak, MI 48067");
    expect(s.nationalPhoneNumber?.text).toBe("(248) 555-0142");
    expect(s.websiteUri?.text).toBe("https://example.com");
    expect(s.types.map((t) => t.text)).toEqual(["plumber"]);
  });

  it("treats blank optional fields as absent rather than empty ShownText", () => {
    const s = createSuggestion({
      placeId: "fake_place_blank",
      origin: "fake",
      displayName: "No Address Co",
      formattedAddress: "   ",
      nationalPhoneNumber: null,
    });
    expect(s.formattedAddress).toBeNull();
    expect(s.nationalPhoneNumber).toBeNull();
  });

  it("defaults businessStatus to unspecified and types to empty", () => {
    const s = fakeSuggestion();
    expect(s.businessStatus).toBe("BUSINESS_STATUS_UNSPECIFIED");
    expect(s.types).toEqual([]);
  });

  it("sets the Google Maps required mark and no sample notice for google_places origin", () => {
    const s = realSuggestion();
    expect(s.attribution.origin).toBe("google_places");
    expect(s.attribution.requiredMark).toBe("Google Maps");
    expect(s.attribution.sampleDataNotice).toBeNull();
    expect(s.attribution.providerCredits).toEqual([{ name: "Acme Data Co", uri: "https://acme.example" }]);
    expect(isFakeSuggestion(s)).toBe(false);
  });

  it("sets no required mark and a sample-data notice for fake origin, never crediting Google", () => {
    const s = fakeSuggestion();
    expect(s.attribution.origin).toBe("fake");
    expect(s.attribution.requiredMark).toBeNull();
    expect(s.attribution.sampleDataNotice).toBe("Sample data. Not from Google Maps.");
    expect(isFakeSuggestion(s)).toBe(true);
  });

  it("throws on toJSON, so JSON.stringify cannot serialize a suggestion", () => {
    const s = realSuggestion();
    expect(() => s.toJSON()).toThrowError(/INV-21/);
    expect(() => JSON.stringify(s)).toThrowError(/INV-21/);
  });

  it("is frozen: a caller cannot bolt on a new field and smuggle it through", () => {
    const s = realSuggestion();
    expect(Object.isFrozen(s)).toBe(true);
    // This module is an ES module, so it runs in strict mode, and adding a
    // property to a frozen, non-extensible object throws rather than
    // silently doing nothing. Either way the field never lands.
    expect(() => {
      // @ts-expect-error the suggestion has no `note` field to begin with.
      s.note = "smuggled";
    }).toThrowError(TypeError);
    expect((s as unknown as { note?: string }).note).toBeUndefined();
  });

  it("isPlaceSuggestion recognizes a real suggestion and rejects a plain object", () => {
    expect(isPlaceSuggestion(realSuggestion())).toBe(true);
    expect(isPlaceSuggestion({ displayName: "not a suggestion" })).toBe(false);
    expect(isPlaceSuggestion(null)).toBe(false);
  });
});

describe("type-level enforcement (INV-21 merge gate)", () => {
  it("a PlaceSuggestion is not assignable to a facts-shaped persistence type", () => {
    // A shape that mirrors business_facts field names exactly, the case that
    // matters: even with matching names, a PlaceSuggestion must not satisfy
    // it, because every readable value here is a ShownText, not a string.
    interface FactsInsertShape {
      displayName: string;
      formattedAddress: string | null;
      nationalPhoneNumber: string | null;
      websiteUri: string | null;
    }

    // Never called. Its body is compiled, never executed, so it proves the
    // assignment is a type error without running anything at test time.
    function wouldPersistDirectly(suggestion: PlaceSuggestion): FactsInsertShape {
      // @ts-expect-error INV-21: ShownText fields are not plain strings, and a
      // PlaceSuggestion must never satisfy a persistence-bound shape by
      // accident, even when the field names line up.
      return suggestion;
    }
    void wouldPersistDirectly;

    // The generic persistence-helper case: no index signature, so it fails a
    // second, independent way.
    function wouldPersistGenerically(suggestion: PlaceSuggestion): Record<string, unknown> {
      // @ts-expect-error INV-21: an interface with no index signature is not
      // assignable to Record<string, unknown>, which is the shape most
      // generic persistence helpers take.
      return suggestion;
    }
    void wouldPersistGenerically;

    expect(true).toBe(true);
  });

  it("placeIdOf is the one escape hatch, and its output is an ordinary string", () => {
    const s = realSuggestion();
    const id: string = placeIdOf(s);
    // Positive control: a plain string assigns to a persistence-bound field
    // with no error, in contrast to the suggestion itself above.
    const row: { place_id: string } = { place_id: id };
    expect(row.place_id).toBe("ChIJ_fake_example_id_1234567890");
  });
});

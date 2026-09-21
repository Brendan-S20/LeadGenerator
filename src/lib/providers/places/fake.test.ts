import { describe, expect, it } from "vitest";
import { isPlacesError } from "./errors";
import { fakePlacesProvider } from "./fake";
import { isFakeSuggestion, placeIdOf } from "./suggestion";

describe("fakePlacesProvider", () => {
  it("finds a business by a substring of its name, case-insensitively", async () => {
    const places = fakePlacesProvider();
    const results = await places.searchByName("woodward plumbing");
    expect(results).toHaveLength(1);
    expect(results[0]?.displayName.text).toBe("Woodward Plumbing & Drain");
  });

  it("finds a business by city", async () => {
    const places = fakePlacesProvider();
    const results = await places.searchByName("Ferndale");
    expect(results.map((r) => r.displayName.text)).toContain("Eight Mile Roofing Co.");
  });

  it("returns an empty array rather than throwing when nothing matches", async () => {
    const places = fakePlacesProvider();
    const results = await places.searchByName("no such business anywhere in this list");
    expect(results).toEqual([]);
  });

  it("is deterministic: the same query returns the same suggestions in the same order every time", async () => {
    const places = fakePlacesProvider();
    const first = await places.searchByName("Metro Detroit".split(" ")[1] ?? "trade");
    const second = await places.searchByName("Metro Detroit".split(" ")[1] ?? "trade");
    expect(first.map((r) => placeIdOf(r))).toEqual(second.map((r) => placeIdOf(r)));
  });

  it("rejects an empty query the same way the live adapter does", async () => {
    const places = fakePlacesProvider();
    await expect(places.searchByName("")).rejects.toSatisfy((err: unknown) => isPlacesError(err));
  });

  it("resolves a known place id through getById", async () => {
    const places = fakePlacesProvider();
    const suggestion = await places.getById("fake_place_woodward_plumbing");
    expect(suggestion.displayName.text).toBe("Woodward Plumbing & Drain");
    expect(placeIdOf(suggestion)).toBe("fake_place_woodward_plumbing");
  });

  it("throws a not_found PlacesError for an unknown but well-shaped place id", async () => {
    const places = fakePlacesProvider();
    await expect(places.getById("fake_place_does_not_exist")).rejects.toSatisfy((err: unknown) => {
      return isPlacesError(err) && err.kind === "not_found";
    });
  });

  it("rejects a malformed place id before ever looking it up", async () => {
    const places = fakePlacesProvider();
    await expect(places.getById("bad id with spaces")).rejects.toSatisfy((err: unknown) => {
      return isPlacesError(err) && err.kind === "invalid_request";
    });
  });

  it("includes a closed listing, so a caller can exercise businessStatus disambiguation", async () => {
    const places = fakePlacesProvider();
    const suggestion = await places.getById("fake_place_hazel_park_handyman");
    expect(suggestion.businessStatus).toBe("CLOSED_PERMANENTLY");
  });

  it("marks every suggestion as fake, with no Google Maps required mark", async () => {
    const places = fakePlacesProvider();
    const results = await places.searchByName("plumbing");
    expect(results.length).toBeGreaterThan(0);
    for (const suggestion of results) {
      expect(isFakeSuggestion(suggestion)).toBe(true);
      expect(suggestion.attribution.requiredMark).toBeNull();
      expect(suggestion.attribution.sampleDataNotice).toBe("Sample data. Not from Google Maps.");
    }
  });

  it("covers Metro Detroit trade verticals a real prospect list would include", async () => {
    const places = fakePlacesProvider();
    const allTypes = new Set<string>();
    for (const query of ["plumbing", "roofing", "electric", "heating", "fence", "lock", "pest"]) {
      const results = await places.searchByName(query);
      for (const r of results) for (const t of r.types) allTypes.add(t.text);
    }
    expect(allTypes.has("plumber")).toBe(true);
    expect(allTypes.has("roofing_contractor")).toBe(true);
    expect(allTypes.has("electrician")).toBe(true);
    expect(allTypes.has("hvac_contractor")).toBe(true);
  });

  it("accepts extra businesses for a test-specific fixture without losing the built-in list", async () => {
    const places = fakePlacesProvider({
      extra: [
        {
          placeId: "fake_place_test_only_business",
          displayName: "Test Only Awnings",
          formattedAddress: "1 Test St, Test City, MI 00000",
          nationalPhoneNumber: "(000) 000-0000",
          websiteUri: null,
          businessStatus: "OPERATIONAL",
          types: ["general_contractor"],
        },
      ],
    });
    const extra = await places.getById("fake_place_test_only_business");
    expect(extra.displayName.text).toBe("Test Only Awnings");
    const builtIn = await places.getById("fake_place_woodward_plumbing");
    expect(builtIn.displayName.text).toBe("Woodward Plumbing & Drain");
  });
});

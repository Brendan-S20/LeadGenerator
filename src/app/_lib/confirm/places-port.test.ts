import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { fakePlacesProvider } from "@/lib/providers/places";
import { setProviders } from "@/lib/providers";
import { confirmPlacesPort, normalizeSuggestion, setConfirmPlacesPort } from "./places-port";
import { fakeConfirmPlacesPort, fakeIdentitySuggestion } from "./testing";

afterEach(() => setConfirmPlacesPort(null));

// `providers()` holds module-level registry state with no reset function, and
// Vitest isolates modules per test *file*, not per test case within one. This
// describe block therefore has to run, and stay, before any `setProviders`
// call in this file, so it is declared first and is the only place that
// exercises the true "nothing configured yet" state.
describe("confirmPlacesPort before any provider registry is configured", () => {
  it("returns null rather than throwing", () => {
    expect(confirmPlacesPort()).toBeNull();
  });

  it("returns the injected port when set, bypassing the registry entirely", async () => {
    const suggestion = fakeIdentitySuggestion();
    setConfirmPlacesPort(fakeConfirmPlacesPort([suggestion]));
    const port = confirmPlacesPort();
    expect(port).not.toBeNull();
    expect(await port!.getById(suggestion.placeId)).toEqual(suggestion);
  });
});

describe("normalizeSuggestion against the real fake adapter", () => {
  const fake = fakePlacesProvider();

  it("reads displayName and phone through ShownText.text, and the place id through placeIdOf", async () => {
    const [raw] = await fake.searchByName("Woodward Plumbing");
    expect(raw).toBeDefined();
    const suggestion = normalizeSuggestion(raw!);
    expect(suggestion.placeId).toBe("fake_place_woodward_plumbing");
    expect(suggestion.fields.displayName).toBe("Woodward Plumbing & Drain");
    expect(suggestion.fields.phone).toBe("(248) 555-0142");
  });

  it("never surfaces street, city, region or postalCode: the adapter has no such fields", async () => {
    const [raw] = await fake.searchByName("Woodward Plumbing");
    const suggestion = normalizeSuggestion(raw!);
    expect(suggestion.fields.street).toBeUndefined();
    expect(suggestion.fields.city).toBeUndefined();
    expect(suggestion.fields.region).toBeUndefined();
    expect(suggestion.fields.postalCode).toBeUndefined();
  });

  it("carries the one-line address as addressLine, not as an adoptable field", async () => {
    const [raw] = await fake.searchByName("Woodward Plumbing");
    const suggestion = normalizeSuggestion(raw!);
    expect(suggestion.addressLine).toBe("411 S Main St, Royal Oak, MI 48067");
  });

  it("marks fake data as sample data, never as attributable to Google", async () => {
    const [raw] = await fake.searchByName("Woodward Plumbing");
    const suggestion = normalizeSuggestion(raw!);
    expect(suggestion.attribution.requiredMark).toBeNull();
    expect(suggestion.attribution.sampleDataNotice).toMatch(/sample data/i);
  });

  it("handles a closed listing (disambiguation fixture) without throwing", async () => {
    const closed = await fake.getById("fake_place_hazel_park_handyman");
    const suggestion = normalizeSuggestion(closed);
    expect(suggestion.fields.displayName).toBe("Hazel Park Handyman");
  });

  it("produces a value with no rating, review, photo, or place-type text on it", async () => {
    const [raw] = await fake.searchByName("Eight Mile Roofing");
    const suggestion = normalizeSuggestion(raw!);
    const json = JSON.stringify(suggestion);
    expect(json).not.toMatch(/rating/i);
    expect(json).not.toMatch(/review/i);
    expect(json).not.toMatch(/photo/i);
    expect(json).not.toContain("roofing_contractor");
  });
});

describe("confirmPlacesPort wired to the real fake provider through the registry", () => {
  // In a `beforeAll`, not the describe body: describe callbacks run during
  // Vitest's collection pass, before any suite's tests execute, so a
  // registry write directly in the body would land before the "before any
  // provider registry is configured" suite above ever runs its assertions.
  beforeAll(() => {
    setProviders({
      models: {} as never,
      places: fakePlacesProvider(),
      gbp: {} as never,
      domains: {} as never,
      email: {} as never,
      outbound: {} as never,
    });
  });

  it("returns normalized suggestions end to end via searchByName and getById", async () => {
    const port = confirmPlacesPort();
    expect(port).not.toBeNull();

    const results = await port!.searchByName("Motor City Electric");
    expect(results).toHaveLength(1);
    expect(results[0]!.placeId).toBe("fake_place_motor_city_electric_works");

    const byId = await port!.getById("fake_place_motor_city_electric_works");
    expect(byId?.fields.displayName).toBe("Motor City Electric Works");
  });

  it("degrades to null on an unknown place id instead of throwing", async () => {
    const port = confirmPlacesPort();
    await expect(port!.getById("does-not-exist")).resolves.toBeNull();
  });
});

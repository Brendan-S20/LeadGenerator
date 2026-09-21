import type { IdentitySuggestion, PlacesIdentityPort } from "./places-port";

/**
 * Test-only double for `PlacesIdentityPort`.
 *
 * Not `src/lib/providers/`, which is the integrations-engineer's territory
 * and is expected to grow a real `fakePlacesProvider` this sprint. This one
 * exists so CONFIRM's own tests do not depend on that landing first or on
 * import order between the two tracks; it implements only the sprint
 * contract shape this screen consumes (`searchByName`, `getById`) and is
 * wired in through `setConfirmPlacesPort`, never through the provider
 * registry.
 */

export function fakeIdentitySuggestion(
  overrides: Partial<IdentitySuggestion> = {},
): IdentitySuggestion {
  return {
    placeId: "places/fake-1",
    label: "Iron Creek Plumbing, 411 S Main St, Ferndale, MI 48220",
    // Matches the real adapter's shape: only displayName and phone are ever
    // adoptable, because the adapter returns one combined address line
    // rather than separate street/city/region/postalCode fields.
    fields: {
      displayName: "Iron Creek Plumbing",
      phone: "(248) 555-0142",
    },
    addressLine: "411 S Main St, Ferndale, MI 48220",
    attribution: { requiredMark: null, sampleDataNotice: "Sample data. Not from Google Maps." },
    ...overrides,
  };
}

export function fakeConfirmPlacesPort(seed: readonly IdentitySuggestion[]): PlacesIdentityPort {
  return {
    async searchByName(query: string) {
      const q = query.trim().toLowerCase();
      if (q.length < 2) return [];
      return seed.filter((s) => s.label.toLowerCase().includes(q));
    },
    async getById(placeId: string) {
      return seed.find((s) => s.placeId === placeId) ?? null;
    },
  };
}

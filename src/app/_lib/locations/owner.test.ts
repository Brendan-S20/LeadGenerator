import { describe, expect, it, vi } from "vitest";

/**
 * Issue #71: a Command owner keeps two locations. Every flow here runs on an
 * in-memory store. The telephony and Business Profile provider modules are
 * replaced with markers, so a test fails if anything in these flows even
 * loads them, let alone constructs a Twilio or Google client.
 */
const loaded = vi.hoisted(() => ({ telephony: false, gbp: false, twilio: false }));
vi.mock("@/lib/providers/telephony", () => {
  loaded.telephony = true;
  return {};
});
vi.mock("@/lib/providers/gbp", () => {
  loaded.gbp = true;
  return {};
});
vi.mock("twilio", () => {
  loaded.twilio = true;
  return {};
});

import { BusinessFacts } from "@/lib/schemas/site";
import { LOCATIONS_LIVE } from "./flag";
import { ownerLocationsView, saveMainProfileId, saveSecondLocation, profileIdOf } from "./owner";
import { memoryLocationsStore, type LocationsStore } from "./store";

const facts = BusinessFacts.parse({
  tenantId: "33333333-3333-4333-8333-333333333333",
  legalName: "Ridgeline Plumbing LLC",
  displayName: "Ridgeline Plumbing",
  phone: "(517) 555-0100",
  street: "100 Main St",
  city: "Lansing",
  region: "MI",
  postalCode: "48933",
  serviceArea: ["Lansing"],
  services: [{ name: "Drain cleaning" }],
});
const COMMAND = { state: "active", tier: "command" } as const;
const NOW = () => new Date("2026-12-02T15:00:00Z");
const SECOND = { displayName: "Ridgeline Plumbing", city: "Jackson", region: "MI", phone: "517-555-0200", gbpLocationId: "locations/2222222222", userId: "owner-1" };

function spyStore(): LocationsStore & { calls: number } {
  const inner = memoryLocationsStore();
  const s = {
    calls: 0,
    async list(slug: string) {
      s.calls += 1;
      return inner.list(slug);
    },
    async put(slug: string, row: Parameters<LocationsStore["put"]>[1]) {
      s.calls += 1;
      return inner.put(slug, row);
    },
    async commit(slug: string, row: Parameters<LocationsStore["put"]>[1], at: Date) {
      s.calls += 1;
      return inner.commit(slug, row, at);
    },
    async history(slug: string) {
      s.calls += 1;
      return inner.history(slug);
    },
  };
  return s;
}

describe("LOCATIONS_LIVE false", () => {
  it("the flag is false in code", () => {
    expect(LOCATIONS_LIVE).toBe(false);
  });

  it("the view is hidden and every action refuses without calling the store", async () => {
    const store = spyStore();
    expect(await ownerLocationsView("ridgeline", COMMAND, facts, { store })).toEqual({ kind: "hidden" });
    expect(await saveSecondLocation("ridgeline", COMMAND, facts, SECOND, { store })).toBe("off");
    expect(await saveMainProfileId("ridgeline", COMMAND, facts, { gbpLocationId: "locations/1111111111", userId: "o" }, { store })).toBe("off");
    expect(store.calls).toBe(0);
  });
});

describe("Command active: two locations", () => {
  it("keeps two locations with different phones and different profile ids", async () => {
    const store = spyStore();
    const deps = { enabled: true, store, now: NOW };
    expect(await saveMainProfileId("ridgeline", COMMAND, facts, { gbpLocationId: "1111111111", userId: "owner-1" }, deps)).toBe("profile_saved");
    expect(await saveSecondLocation("ridgeline", COMMAND, facts, SECOND, deps)).toBe("saved");
    const view = await ownerLocationsView("ridgeline", COMMAND, facts, deps);
    expect(view.kind).toBe("command");
    if (view.kind !== "command") return;
    expect(view.locations).toEqual([
      { position: 1, displayName: "Ridgeline Plumbing", city: "Lansing", region: "MI", phone: "(517) 555-0100", gbpLocationId: "locations/1111111111" },
      { position: 2, displayName: "Ridgeline Plumbing", city: "Jackson", region: "MI", phone: "(517) 555-0200", gbpLocationId: "locations/2222222222" },
    ]);
    const [a, b] = view.locations;
    expect(a!.phone).not.toBe(b!.phone);
    expect(a!.gbpLocationId).not.toBe(b!.gbpLocationId);
    // Location 1 is still the business facts: the saved row carries the profile id, the view reads the facts.
    const rows = await store.list("ridgeline");
    expect(rows.map((r) => r.position)).toEqual([1, 2]);
    expect(rows[1]).toMatchObject({ serviceAreaOnly: true, status: "confirmed", confirmedBy: "owner-1", slug: "jackson" });
    expect(rows[1]!.street).toBeUndefined();
  });

  it("refuses the same phone or the same profile as location 1", async () => {
    const deps = { enabled: true, store: memoryLocationsStore(), now: NOW };
    await saveMainProfileId("ridgeline", COMMAND, facts, { gbpLocationId: "locations/1111111111", userId: "o" }, deps);
    expect(await saveSecondLocation("ridgeline", COMMAND, facts, { ...SECOND, phone: "+1 (517) 555-0100" }, deps)).toBe("same_phone");
    expect(await saveSecondLocation("ridgeline", COMMAND, facts, { ...SECOND, gbpLocationId: "1111111111" }, deps)).toBe("same_profile");
    expect(await saveSecondLocation("ridgeline", COMMAND, facts, { ...SECOND, phone: "555-0200" }, deps)).toBe("phone");
    expect(await saveSecondLocation("ridgeline", COMMAND, facts, { ...SECOND, gbpLocationId: "ChIJN1t_tDeuEmsRUsoyG83frY4" }, deps)).toBe("profile");
    expect((await deps.store.list("ridgeline")).filter((r) => r.position === 2)).toEqual([]);
  });

  it("a profile id is Google's locations/<digits>, never a Places id", () => {
    expect(profileIdOf("")).toBeNull();
    expect(profileIdOf(" 1234567890 ")).toBe("locations/1234567890");
    expect(profileIdOf("locations/1234567890")).toBe("locations/1234567890");
    expect(profileIdOf("ChIJN1t_tDeuEmsRUsoyG83frY4")).toBeUndefined();
  });

  it("editing location 2 replaces it; there is still one second location", async () => {
    const deps = { enabled: true, store: memoryLocationsStore(), now: NOW };
    await saveSecondLocation("ridgeline", COMMAND, facts, SECOND, deps);
    expect(await saveSecondLocation("ridgeline", COMMAND, facts, { ...SECOND, city: "Okemos", gbpLocationId: "" }, deps)).toBe("saved");
    const view = await ownerLocationsView("ridgeline", COMMAND, facts, deps);
    expect(view.kind === "command" && view.locations.map((l) => [l.city, l.gbpLocationId])).toEqual([
      ["Lansing", null],
      ["Okemos", null],
    ]);
  });
});

describe("Foundation and Growth stay at one location", () => {
  for (const tier of ["foundation", "growth"] as const) {
    it(`${tier} cannot add a second and sees the Command line`, async () => {
      const store = spyStore();
      const deps = { enabled: true, store, now: NOW };
      const sub = { state: "active", tier } as const;
      expect(await saveSecondLocation("ridgeline", sub, facts, SECOND, deps)).toBe("plan");
      expect(await saveMainProfileId("ridgeline", sub, facts, { gbpLocationId: "1111111111", userId: "o" }, deps)).toBe("plan");
      expect(await ownerLocationsView("ridgeline", sub, facts, deps)).toEqual({ kind: "single", line: "More than one location is a Command feature." });
      expect(store.calls).toBe(0);
    });
  }

  it("an unpaid or canceled plan sees nothing", async () => {
    const deps = { enabled: true, store: memoryLocationsStore() };
    expect(await ownerLocationsView("ridgeline", { state: "canceled", tier: "command" }, facts, deps)).toEqual({ kind: "hidden" });
    expect(await saveSecondLocation("ridgeline", { state: "claimed", tier: "command" }, facts, SECOND, deps)).toBe("plan");
  });
});

describe("no provider client", () => {
  it("no Twilio or Google client module was loaded by any flow above", () => {
    expect(loaded).toEqual({ telephony: false, gbp: false, twilio: false });
  });
});

import { describe, expect, it, vi } from "vitest";

/**
 * Issue #71: the public location pages, at the serve step. With the flag off
 * nothing is read. With it on (tests only): one page per published location
 * of a Command site, and only from two. No street, Google profile id or price
 * in the HTML. Provider modules are replaced with markers, so a test fails if
 * any flow here even loads Twilio, Google, email or the outbound sender.
 */
const loaded = vi.hoisted(() => ({ telephony: false, gbp: false, twilio: false, email: false, outbound: false }));
vi.mock("@/lib/providers/telephony", () => {
  loaded.telephony = true;
  return {};
});
vi.mock("@/lib/providers/gbp", () => {
  loaded.gbp = true;
  return {};
});
vi.mock("@/lib/providers/email", () => {
  loaded.email = true;
  return {};
});
vi.mock("@/lib/providers/outbound", () => {
  loaded.outbound = true;
  return {};
});
vi.mock("twilio", () => {
  loaded.twilio = true;
  return {};
});

import { BusinessFacts } from "@/lib/schemas/site";
import { LOCATIONS_LIVE } from "./flag";
import { saveMainProfileId, saveSecondLocation } from "./owner";
import { serveLocationPage, type LocationServeDeps } from "./serve";
import { memoryLocationsStore, type LocationsStore } from "./store";

const SLUG = "ridgeline";
const facts = BusinessFacts.parse({
  tenantId: "33333333-3333-4333-8333-333333333333",
  legalName: "Ridgeline Plumbing LLC",
  displayName: "Ridgeline Plumbing",
  phone: "(517) 555-0100",
  street: "100 Main St",
  city: "Lansing",
  region: "MI",
  postalCode: "48933",
  serviceArea: ["Lansing", "East Lansing"],
  services: [{ name: "Drain cleaning" }],
});
const HOME = [
  "<!doctype html><html><head><title>Ridgeline Plumbing</title>",
  '<meta name="description" content="Home">',
  '<link rel="canonical" href="https://ridgeline.example/">',
  '<script type="application/ld+json">{"@type":"Plumber"}</script>',
  "</head><body><header>Ridgeline Plumbing</header>",
  '<main id="main"><h1>Home page body</h1></main>',
  "<footer>Ridgeline Plumbing<p>100 Main St<br>Lansing, MI 48933</p></footer></body></html>",
].join("\n");
const COMMAND = { state: "active", tier: "command" } as const;
const NOW = () => new Date("2026-12-02T15:00:00Z");
const PROFILE_1 = "locations/1111111111";
const PROFILE_2 = "locations/2222222222";
const SECOND = { displayName: "Ridgeline Plumbing", city: "Jackson", region: "MI", phone: "517-555-0200", gbpLocationId: PROFILE_2, userId: "owner-1" };
const PRICE = /\$\s?(?:150|149|299|549)\b/;

function spy(): { deps: LocationServeDeps; reads: string[]; store: LocationsStore } {
  const reads: string[] = [];
  const store = memoryLocationsStore();
  const counted: LocationsStore = {
    list: async (s) => {
      reads.push("business_locations");
      return await store.list(s);
    },
    put: (s, r) => store.put(s, r),
    commit: (s, r, at) => store.commit(s, r, at),
    history: (s) => store.history(s),
  };
  return {
    reads,
    store,
    deps: {
      enabled: true,
      store: () => counted,
      subscription: async () => (reads.push("subscription"), { ...COMMAND }),
      facts: async () => (reads.push("facts"), facts),
    },
  };
}

async function withTwo(): Promise<ReturnType<typeof spy>> {
  const s = spy();
  const owner = { enabled: true, store: s.store, now: NOW };
  expect(await saveSecondLocation(SLUG, COMMAND, facts, SECOND, owner)).toBe("saved");
  expect(await saveMainProfileId(SLUG, COMMAND, facts, { gbpLocationId: PROFILE_1, userId: "owner-1" }, owner)).toBe("profile_saved");
  s.reads.length = 0;
  return s;
}

describe("LOCATIONS_LIVE false", () => {
  it("the flag is false in code", () => {
    expect(LOCATIONS_LIVE).toBe(false);
  });

  it("every location path answers null (the caller's ordinary 404) before any read", async () => {
    const s = await withTwo();
    const off = { ...s.deps, enabled: false };
    for (const path of ["/locations/jackson", "/locations/lansing", "/locations/", "/locations/NOPE", "/"]) {
      expect(await serveLocationPage(SLUG, path, HOME, off)).toBeNull();
    }
    expect(s.reads).toEqual([]);
  });

  it("the real deps answer null without touching any store", async () => {
    expect(await serveLocationPage(SLUG, "/locations/jackson", HOME)).toBeNull();
  });
});

describe("LOCATIONS_LIVE on (tests only): Command with two published locations", () => {
  it("serves one page per location at /locations/<slug>", async () => {
    const { deps } = await withTwo();
    const jackson = await serveLocationPage(SLUG, "/locations/jackson", HOME, deps);
    const lansing = await serveLocationPage(SLUG, "/locations/lansing", HOME, deps);
    expect(jackson?.kind).toBe("page");
    expect(lansing?.kind).toBe("page");
    if (jackson?.kind !== "page" || lansing?.kind !== "page") return;
    expect(jackson.html).toContain("Ridgeline Plumbing in Jackson</h1>");
    expect(jackson.html).toContain("Jackson, MI");
    expect(jackson.html).toContain('href="tel:5175550200"');
    expect(jackson.html).toContain('<link rel="canonical" href="https://ridgeline.example/locations/jackson">');
    expect(lansing.html).toContain("Ridgeline Plumbing in Lansing</h1>");
    expect(lansing.html).toContain('<link rel="canonical" href="https://ridgeline.example/locations/lansing">');
    expect(lansing.html).toContain("<header>Ridgeline Plumbing</header>");
    expect(lansing.html).toContain("<p>Lansing, MI 48933</p></footer>");
    expect(lansing.html).not.toContain("Home page body");
  });

  it("shows no street, no Google profile id, no price and no structured data", async () => {
    const { deps } = await withTwo();
    for (const path of ["/locations/jackson", "/locations/lansing"]) {
      const res = await serveLocationPage(SLUG, path, HOME, deps);
      if (res?.kind !== "page") throw new Error(`no page at ${path}`);
      expect(res.html).not.toContain("100 Main St");
      expect(res.html).not.toContain("google.com/maps");
      expect(res.html).not.toContain(PROFILE_1);
      expect(res.html).not.toContain(PROFILE_2);
      expect(res.html).not.toMatch(/locations\/\d+/);
      expect(res.html).not.toMatch(PRICE);
      expect(res.html).not.toContain("application/ld+json");
      expect(res.html).not.toContain("<script");
    }
  });

  it("an unknown, malformed or removed slug is not_found", async () => {
    const { deps } = await withTwo();
    for (const path of ["/locations/detroit", "/locations/Jackson", "/locations/", "/locations/a/b"]) {
      expect(await serveLocationPage(SLUG, path, HOME, deps)).toEqual({ kind: "not_found" });
    }
    expect(await serveLocationPage(SLUG, "/about", HOME, deps)).toBeNull();
  });
});

describe("pages begin at two", () => {
  it("one published location publishes no location page", async () => {
    const { deps } = spy();
    expect(await serveLocationPage(SLUG, "/locations/lansing", HOME, deps)).toEqual({ kind: "not_found" });
  });

  it("an unconfirmed second location publishes no page for either", async () => {
    const s = await withTwo();
    const rows = await s.store.list(SLUG);
    const second = rows.find((r) => r.position === 2)!;
    await s.store.put(SLUG, { ...second, status: "draft", confirmedAt: undefined });
    expect(await serveLocationPage(SLUG, "/locations/jackson", HOME, s.deps)).toEqual({ kind: "not_found" });
    expect(await serveLocationPage(SLUG, "/locations/lansing", HOME, s.deps)).toEqual({ kind: "not_found" });
  });
});

describe("Foundation and Growth cannot get a second location", () => {
  for (const tier of ["foundation", "growth"] as const) {
    it(`${tier}: the owner cannot add one, and no location page serves even with rows present`, async () => {
      const s = await withTwo();
      const plan = { state: "active", tier } as const;
      expect(await saveSecondLocation(SLUG, plan, facts, SECOND, { enabled: true, store: memoryLocationsStore(), now: NOW })).toBe("plan");
      const deps = { ...s.deps, subscription: async () => plan };
      expect(await serveLocationPage(SLUG, "/locations/jackson", HOME, deps)).toEqual({ kind: "not_found" });
      expect(await serveLocationPage(SLUG, "/locations/lansing", HOME, deps)).toEqual({ kind: "not_found" });
    });
  }

  it("a canceled Command plan serves no location page", async () => {
    const s = await withTwo();
    const deps = { ...s.deps, subscription: async () => ({ state: "canceled", tier: "command" }) as const };
    expect(await serveLocationPage(SLUG, "/locations/jackson", HOME, deps)).toEqual({ kind: "not_found" });
  });
});

describe("a store whose read fails (flag on, tests only)", () => {
  it("answers not_found, never an error page", async () => {
    const { deps } = spy();
    const refusing: LocationServeDeps = { ...deps, store: () => ({ list: async () => Promise.reject(new Error("read failed")), put: async () => undefined, commit: async () => undefined, history: async () => [] }) };
    expect(await serveLocationPage(SLUG, "/locations/jackson", HOME, refusing)).toEqual({ kind: "not_found" });
  });
});

describe("no provider client", () => {
  it("no Twilio, Google, email or outbound module was loaded by any flow above", () => {
    expect(loaded).toEqual({ telephony: false, gbp: false, twilio: false, email: false, outbound: false });
  });
});

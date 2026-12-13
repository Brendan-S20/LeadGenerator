import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { saveProspect } from "@/app/_lib/sites/store";
import { ownerSuppliedProof, useFixtureModels, vandenbergFacts } from "@/app/_lib/publish/testing";
import { setLocationsStoreForTests, memoryLocationsStore, type LocationsStore } from "@/app/_lib/locations/store";
import { setLocationServeDepsForTests, defaultLocationServeDeps } from "@/app/_lib/locations/serve";
import { saveSecondLocation } from "@/app/_lib/locations/owner";
import { GET } from "./route";

/**
 * Issue #71 through the tenant route, files mode. With LOCATIONS_LIVE false
 * (the code value) every /locations path is byte-for-byte the page 404 an
 * unknown path answers, and no locations store is touched. With the serve
 * step switched on in this test only, a Command site with two published
 * locations serves both pages inside its chrome, with no street, profile id
 * or price in the location section and no script.
 */

const SLUG = "alpha-roofing";
const COMMAND = { state: "active", tier: "command" } as const;
let dir: string;
let touched: number;
let backing: LocationsStore;

const params = (path: string) => ({ params: Promise.resolve({ path: path === "/" ? undefined : path.slice(1).split("/") }) });
function get(path: string): NextRequest {
  const host = `${SLUG}.customerready.app`;
  return new NextRequest(new URL(`http://${host}${path}`), { headers: new Headers({ host, "x-northlight-host": host, "x-northlight-slug": SLUG }) });
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "northlight-locations-route-"));
  process.env.NORTHLIGHT_PROSPECTS_DIR = join(dir, "prospects");
  process.env.NORTHLIGHT_SITES_DIR = join(dir, "sites");
  useFixtureModels();
  touched = 0;
  backing = memoryLocationsStore();
  setLocationsStoreForTests({
    list: async (s) => {
      touched += 1;
      return await backing.list(s);
    },
    commit: async (s, r, at) => {
      touched += 1;
      await backing.commit(s, r, at);
    },
    put: async (s, r) => {
      touched += 1;
      await backing.put(s, r);
    },
    history: (s) => backing.history(s),
  });
  await saveProspect({ slug: SLUG, facts: vandenbergFacts(), proof: ownerSuppliedProof() });
  expect((await GET(get("/"), params("/"))).status).toBe(200);
  const second = { displayName: vandenbergFacts().displayName, city: "St. Clair Shores", region: "MI", phone: "586-555-0199", gbpLocationId: "locations/2222222222", userId: "owner-1" };
  expect(await saveSecondLocation(SLUG, COMMAND, vandenbergFacts(), second, { enabled: true, store: backing, now: () => new Date("2026-12-02T15:00:00Z") })).toBe("saved");
});

afterEach(() => {
  setLocationServeDepsForTests(undefined);
  setLocationsStoreForTests(null);
  rmSync(dir, { recursive: true, force: true });
  for (const k of ["NORTHLIGHT_PROSPECTS_DIR", "NORTHLIGHT_SITES_DIR"]) delete process.env[k];
});

describe("LOCATIONS_LIVE false: the code value", () => {
  it("every location path answers exactly the unknown-path 404, and no store is read", async () => {
    const unknown = await GET(get("/no-such-page"), params("/no-such-page"));
    const want = { status: unknown.status, body: await unknown.text(), csp: unknown.headers.get("content-security-policy") };
    expect(want.status).toBe(404);
    for (const path of ["/locations/st-clair-shores", "/locations/grosse-pointe-woods", "/locations/", "/locations/x/y"]) {
      const res = await GET(get(path), params(path));
      expect({ status: res.status, body: await res.text(), csp: res.headers.get("content-security-policy") }, path).toEqual(want);
    }
    expect(touched).toBe(0);
  });
});

describe("the serve step on, in this test only", () => {
  beforeEach(() => {
    setLocationServeDepsForTests({ ...defaultLocationServeDeps(), enabled: true, subscription: async () => COMMAND });
  });

  it("serves one page per published location, in the site's chrome, with no script", async () => {
    for (const [path, h1] of [
      ["/locations/grosse-pointe-woods", "Vandenberg Roofing in Grosse Pointe Woods</h1>"],
      ["/locations/st-clair-shores", "Vandenberg Roofing in St. Clair Shores</h1>"],
    ] as const) {
      const res = await GET(get(path), params(path));
      expect(res.status, path).toBe(200);
      expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      expect(res.headers.get("content-security-policy")).toContain("script-src 'none'");
      const html = await res.text();
      expect(html).toContain(h1);
      expect(html).not.toMatch(/<script(?! type="application\/ld\+json")/);
      expect(html).not.toContain("19340 Mack Ave");
      expect(html).not.toContain("google.com/maps");
      expect(html).not.toContain("2222222222");
      expect(html).not.toMatch(/\$\s?(?:150|149|299|549)\b/);
    }
    expect(touched).toBeGreaterThan(0);
  });

  it("a Growth site gets no location page", async () => {
    setLocationServeDepsForTests({ ...defaultLocationServeDeps(), enabled: true, subscription: async () => ({ state: "active", tier: "growth" }) });
    const res = await GET(get("/locations/st-clair-shores"), params("/locations/st-clair-shores"));
    expect(res.status).toBe(404);
  });
});

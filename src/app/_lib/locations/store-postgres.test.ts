import { describe, expect, it, vi } from "vitest";

/**
 * Issue #71: the postgres locations store against a scripted PostgREST, the
 * way every other adapter's request shapes are proven. No request leaves the
 * process; nothing here reaches Twilio, Google, email or text.
 *
 * With `LOCATIONS_LIVE` false (the real deps), the serve step and both owner
 * actions make zero requests to the database. With the flag on (tests only),
 * the store reads and writes `business_locations` and `location_events`
 * through the service-role client, and 0 rows read as the single implicit
 * location (no location page).
 */
const loaded = vi.hoisted(() => ({ telephony: false, gbp: false, twilio: false, email: false, outbound: false }));
vi.mock("@/lib/providers/telephony", () => ((loaded.telephony = true), {}));
vi.mock("@/lib/providers/gbp", () => ((loaded.gbp = true), {}));
vi.mock("@/lib/providers/email", () => ((loaded.email = true), {}));
vi.mock("@/lib/providers/outbound", () => ((loaded.outbound = true), {}));
vi.mock("twilio", () => ((loaded.twilio = true), {}));

import { createDbClient } from "@/lib/providers/db/client";
import { pgHelpersOf, postgresDb } from "@/lib/providers/db/postgres";
import { BusinessFacts } from "@/lib/schemas/site";
import { LOCATIONS_LIVE } from "./flag";
import { saveMainProfileId, saveSecondLocation } from "./owner";
import { serveLocationPage, type LocationServeDeps } from "./serve";
import { napSha256, postgresLocationsStore } from "./store-postgres";

const ENV = { SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test_only_0123456789" };
const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const LOC_1 = "11111111-1111-4111-8111-111111111111";
const LOC_2 = "22222222-2222-4222-8222-222222222222";
const SLUG = "ridgeline";
const COMMAND = { state: "active", tier: "command" } as const;
const NOW = () => new Date("2026-12-02T15:00:00Z");
const PRICE = /\$\s?(?:150|149|299|549)\b/;

const facts = BusinessFacts.parse({
  tenantId: TENANT_ID,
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
  "</head><body><header>Ridgeline Plumbing</header>",
  '<main id="main"><h1>Home page body</h1></main>',
  "<footer>Ridgeline Plumbing</footer></body></html>",
].join("\n");
const SECOND = { displayName: "Ridgeline Plumbing", city: "Jackson", region: "MI", phone: "517-555-0200", gbpLocationId: "locations/2222222222", userId: "owner-1" };

interface Req {
  method: string;
  table: string;
  params: URLSearchParams;
  prefer: string;
  body: unknown;
}

const json = (body: unknown, status = 200) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A scripted PostgREST over an in-memory `business_locations` and `location_events`. */
function harness(initial: Array<Record<string, unknown>> = []) {
  const requests: Req[] = [];
  const locations = initial.map((r) => ({ ...r }));
  const events: Array<Record<string, unknown>> = [];
  let ids = 0;
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    const req: Req = {
      method: (init?.method ?? "GET").toUpperCase(),
      table: url.pathname.replace("/rest/v1/", ""),
      params: url.searchParams,
      prefer: headers.get("prefer") ?? "",
      body: typeof init?.body === "string" && init.body !== "" ? (JSON.parse(init.body) as unknown) : undefined,
    };
    requests.push(req);
    const p = req.params;
    if (req.table === "tenants" && req.method === "GET") return json([{ id: TENANT_ID }]);
    if (req.table === "business_locations" && req.method === "GET") {
      let out = locations.filter((r) => `eq.${r.tenant_id}` === p.get("tenant_id"));
      if (p.get("position")) out = out.filter((r) => `eq.${r.position}` === p.get("position"));
      if (p.get("status") === "neq.removed") out = out.filter((r) => r.status !== "removed");
      out = [...out].sort((a, b) => Number(a.position) - Number(b.position));
      if (p.get("select") === "id") return json(out.map((r) => ({ id: r.id })));
      return json(out);
    }
    if (req.table === "business_locations" && req.method === "POST") {
      const row = { ...(req.body as Record<string, unknown>) };
      locations.push(row);
      return json([{ id: row.id }], 201);
    }
    if (req.table === "business_locations" && req.method === "PATCH") {
      const target = locations.find((r) => `eq.${r.id}` === p.get("id") && `eq.${r.tenant_id}` === p.get("tenant_id"));
      if (!target) return json([]);
      Object.assign(target, req.body as Record<string, unknown>);
      return json([{ id: target.id }]);
    }
    if (req.table === "location_events" && req.method === "POST") {
      events.push({ ...(req.body as Record<string, unknown>) });
      return json([{ id: (req.body as { id: string }).id }], 201);
    }
    if (req.table === "location_events" && req.method === "GET") {
      return json(events.filter((e) => `eq.${e.tenant_id}` === p.get("tenant_id") && `eq.${e.kind}` === p.get("kind")));
    }
    return json({ message: `unscripted ${req.method} ${req.table}` }, 500);
  }) as typeof fetch;
  const client = createDbClient({ env: ENV, fetchImpl, logger: () => undefined, sleep: async () => undefined, maxAttempts: 1 });
  const helpers = pgHelpersOf(postgresDb({ client, logger: () => undefined }));
  if (!helpers) throw new Error("the adapter registers its helpers");
  const store = postgresLocationsStore(helpers, () => [LOC_1, LOC_2, "33333333-3333-4333-8333-333333333333", "44444444-4444-4444-8444-444444444444"][ids++] ?? `ffffffff-ffff-4fff-8fff-${String(ids).padStart(12, "0")}`);
  return { store, requests, locations, events };
}

const dbTraffic = (requests: Req[]) => requests.filter((r) => r.table === "business_locations" || r.table === "location_events" || r.table === "tenants");

const serveDeps = (store: ReturnType<typeof harness>["store"], enabled: boolean): LocationServeDeps => ({
  enabled,
  store: () => store,
  subscription: async () => ({ ...COMMAND }),
  facts: async () => facts,
});

describe("LOCATIONS_LIVE false: zero store calls, zero table reads", () => {
  it("the flag is false in code", () => {
    expect(LOCATIONS_LIVE).toBe(false);
  });

  it("the serve step answers null and makes no request, with the postgres store in hand", async () => {
    const h = harness();
    let storeAsked = 0;
    const deps: LocationServeDeps = { ...serveDeps(h.store, LOCATIONS_LIVE), store: () => (storeAsked++, h.store) };
    for (const path of ["/locations/jackson", "/locations/lansing", "/", "/services"]) {
      expect(await serveLocationPage(SLUG, path, HOME, deps)).toBeNull();
    }
    expect(storeAsked).toBe(0);
    expect(h.requests).toEqual([]);
  });

  it("both owner actions answer off and make no request", async () => {
    const h = harness();
    const owner = { store: h.store, now: NOW }; // no `enabled`: the real LOCATIONS_LIVE decides
    expect(await saveSecondLocation(SLUG, COMMAND, facts, SECOND, owner)).toBe("off");
    expect(await saveMainProfileId(SLUG, COMMAND, facts, { gbpLocationId: "locations/1111111111", userId: "owner-1" }, owner)).toBe("off");
    expect(h.requests).toEqual([]);
  });
});

describe("flag on, tests only: the postgres store", () => {
  it("0 rows read as the one implicit location: no location page", async () => {
    const h = harness();
    expect(await h.store.list(SLUG)).toEqual([]);
    expect(await serveLocationPage(SLUG, "/locations/lansing", HOME, serveDeps(h.store, true))).toEqual({ kind: "not_found" });
    const read = h.requests.find((r) => r.table === "business_locations" && r.method === "GET");
    expect(read?.params.get("tenant_id")).toBe(`eq.${TENANT_ID}`);
  });

  it("saving location 2 inserts one row and one confirmed event, through the service-role client", async () => {
    const h = harness();
    expect(await saveSecondLocation(SLUG, COMMAND, facts, SECOND, { enabled: true, store: h.store, now: NOW })).toBe("saved");
    const insert = h.requests.find((r) => r.table === "business_locations" && r.method === "POST");
    expect(insert?.prefer).toMatch(/resolution=ignore-duplicates/);
    expect(insert?.body).toMatchObject({
      id: LOC_1,
      tenant_id: TENANT_ID,
      position: 2,
      slug: "jackson",
      service_area_only: true,
      street: null,
      city: "Jackson",
      region: "MI",
      phone: "(517) 555-0200",
      gbp_location_id: "locations/2222222222",
      status: "confirmed",
      confirmed_by: "owner-1",
      confirmed_at: "2026-12-02T15:00:00.000Z",
    });
    expect(h.events).toHaveLength(1);
    expect(h.events[0]).toMatchObject({ tenant_id: TENANT_ID, location_id: LOC_1, kind: "confirmed", actor: "owner-1" });
    expect(String(h.events[0]!.nap_sha256)).toMatch(/^[0-9a-f]{64}$/);
    expect(h.requests.some((r) => r.method === "DELETE")).toBe(false);
  });

  it("saving location 2 again updates the same row by id, never a second insert", async () => {
    const h = harness();
    const owner = { enabled: true, store: h.store, now: NOW };
    expect(await saveSecondLocation(SLUG, COMMAND, facts, SECOND, owner)).toBe("saved");
    expect(await saveSecondLocation(SLUG, COMMAND, facts, { ...SECOND, phone: "517-555-0300" }, owner)).toBe("saved");
    expect(h.locations).toHaveLength(1);
    const patch = h.requests.find((r) => r.table === "business_locations" && r.method === "PATCH");
    expect(patch?.params.get("id")).toBe(`eq.${LOC_1}`);
    expect(patch?.params.get("tenant_id")).toBe(`eq.${TENANT_ID}`);
    expect(h.locations[0]).toMatchObject({ phone: "(517) 555-0300" });
    expect(h.events).toHaveLength(2);
  });

  it("two saved locations serve two pages, with no street, profile id or price", async () => {
    const h = harness();
    const owner = { enabled: true, store: h.store, now: NOW };
    expect(await saveSecondLocation(SLUG, COMMAND, facts, SECOND, owner)).toBe("saved");
    expect(await saveMainProfileId(SLUG, COMMAND, facts, { gbpLocationId: "locations/1111111111", userId: "owner-1" }, owner)).toBe("profile_saved");
    const rows = await h.store.list(SLUG);
    expect(rows.map((r) => [r.position, r.slug, r.status])).toEqual([
      [1, "lansing", "confirmed"],
      [2, "jackson", "confirmed"],
    ]);
    const page = await serveLocationPage(SLUG, "/locations/jackson", HOME, serveDeps(h.store, true));
    expect(page?.kind).toBe("page");
    const html = page && page.kind === "page" ? page.html : "";
    expect(html).not.toContain("100 Main St");
    expect(html).not.toContain("locations/2222222222");
    expect(html).not.toMatch(PRICE);
  });

  it("a malformed row fails the read, and the serve step answers not_found", async () => {
    const h = harness([{ id: LOC_2, tenant_id: TENANT_ID, position: 2, slug: "Not A Slug" }]);
    await expect(h.store.list(SLUG)).rejects.toThrow();
    expect(await serveLocationPage(SLUG, "/locations/jackson", HOME, serveDeps(h.store, true))).toEqual({ kind: "not_found" });
  });

  it("the NAP digest is stable and changes with the phone", () => {
    const base = { id: "x", tenantId: TENANT_ID, position: 2, slug: "jackson", displayName: "R", serviceAreaOnly: true, city: "Jackson", region: "MI", phone: "(517) 555-0200", serviceArea: [], services: [], licenses: [], status: "confirmed" as const };
    expect(napSha256(base)).toBe(napSha256({ ...base }));
    expect(napSha256(base)).not.toBe(napSha256({ ...base, phone: "(517) 555-0300" }));
  });
});

describe("no provider client", () => {
  it("no Twilio, Google, email or outbound module was loaded", () => {
    expect(loaded).toEqual({ telephony: false, gbp: false, twilio: false, email: false, outbound: false });
    expect(dbTraffic([])).toEqual([]);
  });
});

describe("history (#12): when each location was on the site", () => {
  const owner = (h: ReturnType<typeof harness>) => ({ enabled: true, store: h.store, now: NOW });
  const stamp = (h: ReturnType<typeof harness>, i: number, at: string) => Object.assign(h.events[i]!, { created_at: at });

  it("starts at the first confirmation, not the latest edit", async () => {
    const h = harness();
    await saveSecondLocation(SLUG, COMMAND, facts, SECOND, owner(h));
    await saveSecondLocation(SLUG, COMMAND, facts, { ...SECOND, phone: "517-555-0300" }, owner(h));
    stamp(h, 0, "2026-11-02T00:00:00+00:00");
    stamp(h, 1, "2026-11-20T00:00:00+00:00");
    expect(await h.store.history(SLUG)).toEqual([{ position: 2, from: new Date("2026-11-02T00:00:00Z"), to: null }]);
  });

  it("fails rather than guess a start when a confirmed location has no event", async () => {
    const h = harness();
    await saveSecondLocation(SLUG, COMMAND, facts, SECOND, owner(h));
    h.events.length = 0;
    await expect(h.store.history(SLUG)).rejects.toThrow(/no confirmation event/);
  });
});

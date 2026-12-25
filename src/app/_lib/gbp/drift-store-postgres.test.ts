import { describe, expect, it } from "vitest";
import { createDbClient } from "@/lib/providers/db/client";
import { DbError } from "@/lib/providers/db/errors";
import { pgHelpersOf, postgresDb } from "@/lib/providers/db/postgres";
import { itemTableMissing } from "./drift";
import { postgresDriftItemStore } from "./drift-store-postgres";
import { SLUG } from "./testing";

/** Issue #64 slice 64-B: the drift item store against a scripted PostgREST. No request leaves the process. */

const ENV = { SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test_only_0123456789" };
const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ITEM_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PLAN = "a".repeat(64);
const NOW = new Date("2026-12-11T03:00:00.000Z");
const CHANGES = [{ field: "phone" as const, after: "+13135550100" }];

interface Req {
  method: string;
  table: string;
  params: URLSearchParams;
  body: unknown;
}
const json = (body: unknown, status = 200) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function harness(handler: (req: Req) => Response) {
  const requests: Req[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const req: Req = {
      method: (init?.method ?? "GET").toUpperCase(),
      table: url.pathname.replace("/rest/v1/", ""),
      params: url.searchParams,
      body: typeof init?.body === "string" && init.body !== "" ? (JSON.parse(init.body) as unknown) : undefined,
    };
    requests.push(req);
    return handler(req);
  }) as typeof fetch;
  const client = createDbClient({ env: ENV, fetchImpl, logger: () => undefined, sleep: async () => undefined, maxAttempts: 2 });
  const helpers = pgHelpersOf(postgresDb({ client, logger: () => undefined }));
  if (!helpers) throw new Error("the adapter registers its helpers");
  return { store: postgresDriftItemStore(helpers), requests };
}

const tenantLookup = (req: Req): Response | null => (req.table === "tenants" && req.method === "GET" && req.params.get("select") === "id" ? json([{ id: TENANT_ID }]) : null);
const row = (patch: Record<string, unknown> = {}) => ({ id: ITEM_ID, location_id: "loc-1", plan_id: PLAN, changes: CHANGES, state: "open", opened_at: "2026-12-11T03:00:00+00:00", ...patch });
const input = { tenantSlug: SLUG, locationId: "loc-1", planId: PLAN, changes: CHANGES, openedAt: NOW };

describe("postgresDriftItemStore (0075)", () => {
  it("held pages the items and names each tenant and location once, leaving out an id with no tenant", async () => {
    const orphan = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const raw = [
      { tenant_id: TENANT_ID, location_id: "loc-1" },
      { tenant_id: TENANT_ID, location_id: "loc-1" },
      { tenant_id: orphan, location_id: "loc-2" },
    ];
    const h = harness((req) => (req.table === "tenants" ? json([{ id: TENANT_ID, slug: SLUG }]) : json(raw)));
    expect(await h.store.held()).toEqual([{ tenantSlug: SLUG, locationId: "loc-1" }]);
    expect(h.requests[0]!.params.get("select")).toBe("tenant_id,location_id");
    expect(h.requests[1]!.params.get("id")).toBe(`in.(${TENANT_ID},${orphan})`);
  });

  it("a missing table (a database without 0075) reads as a DbError whose code the drift run treats as fatal", async () => {
    const h = harness((req) => tenantLookup(req) ?? json({ code: "PGRST205", message: "Could not find the table 'public.gbp_drift_items' in the schema cache" }, 404));
    const error = await h.store.openFor(SLUG, "loc-1").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DbError);
    expect(itemTableMissing(error)).toBe(true);
    expect(itemTableMissing(new DbError("conflict", "x", { code: "23505" }))).toBe(false);
  });

  it("open inserts one open row by tenant id and maps it back with the slug", async () => {
    const h = harness((req) => tenantLookup(req) ?? json(row()));
    const saved = await h.store.open(input);
    expect(h.requests[1]).toMatchObject({ method: "POST", table: "gbp_drift_items", body: { tenant_id: TENANT_ID, location_id: "loc-1", plan_id: PLAN, changes: CHANGES, state: "open", opened_at: NOW.toISOString() } });
    expect(saved).toEqual({ id: ITEM_ID, tenantSlug: SLUG, locationId: "loc-1", planId: PLAN, changes: CHANGES, state: "open", openedAt: NOW });
  });

  it("open that loses the one-open-per-location race returns the existing open item, not a second", async () => {
    const winner = row({ id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", plan_id: "b".repeat(64) });
    const h = harness((req) => tenantLookup(req) ?? (req.method === "POST" ? json({ code: "23505", message: "duplicate key value violates unique constraint \"gbp_drift_items_open_location\"" }, 409) : json(winner)));
    const saved = await h.store.open(input);
    expect(saved.id).toBe("cccccccc-cccc-4ccc-8ccc-cccccccccccc");
    expect(saved.state).toBe("open");
    const read = h.requests.at(-1)!;
    expect(read.method).toBe("GET");
    expect(read.params.get("state")).toBe("eq.open");
    expect(read.params.get("location_id")).toBe("eq.loc-1");
    expect(h.requests.filter((r) => r.method === "POST")).toHaveLength(1);
  });

  it("open rethrows a conflict when no open row can be read back, and any other error", async () => {
    const conflict = harness((req) => tenantLookup(req) ?? (req.method === "POST" ? json({ code: "23505", message: "dup" }, 409) : json(null)));
    await expect(conflict.store.open(input)).rejects.toBeInstanceOf(DbError);
    const down = harness((req) => tenantLookup(req) ?? json({ message: "boom" }, 400));
    await expect(down.store.open(input)).rejects.toBeInstanceOf(DbError);
  });

  it("openFor reads the open row of this tenant and location; an unknown tenant reads null with one request", async () => {
    const h = harness((req) => tenantLookup(req) ?? json(row()));
    expect(await h.store.openFor(SLUG, "loc-1")).toMatchObject({ id: ITEM_ID, planId: PLAN, state: "open" });
    const read = h.requests[1]!;
    expect(read.params.get("tenant_id")).toBe(`eq.${TENANT_ID}`);
    expect(read.params.get("location_id")).toBe("eq.loc-1");
    expect(read.params.get("state")).toBe("eq.open");
    const none = harness((req) => (req.table === "tenants" ? json([]) : json(null, 500)));
    expect(await none.store.openFor("nobody", "loc-1")).toBeNull();
    expect(none.requests).toHaveLength(1);
  });

  it("openFor reads null when nothing is open, and fails loudly on a row that is not 0075's shape", async () => {
    expect(await harness((req) => tenantLookup(req) ?? json(null)).store.openFor(SLUG, "loc-1")).toBeNull();
    await expect(harness((req) => tenantLookup(req) ?? json(row({ plan_id: "short" }))).store.openFor(SLUG, "loc-1")).rejects.toMatchObject({ kind: "malformed_response" });
  });

  it("decide sets the state and decided_at on this tenant's open row; false when nothing matched", async () => {
    const h = harness((req) => tenantLookup(req) ?? json({ id: ITEM_ID }));
    expect(await h.store.decide(ITEM_ID, SLUG, "approved", NOW)).toBe(true);
    const patch = h.requests.at(-1)!;
    expect(patch).toMatchObject({ method: "PATCH", table: "gbp_drift_items", body: { state: "approved", decided_at: NOW.toISOString() } });
    expect(patch.params.get("tenant_id")).toBe(`eq.${TENANT_ID}`);
    expect(patch.params.get("state")).toBe("eq.open");
    expect(await harness((req) => tenantLookup(req) ?? json(null)).store.decide(ITEM_ID, SLUG, "dismissed", NOW)).toBe(false);
    const none = harness((req) => (req.table === "tenants" ? json([]) : json(null, 500)));
    expect(await none.store.decide(ITEM_ID, "nobody", "dismissed", NOW)).toBe(false);
    expect(none.requests).toHaveLength(1);
    const bad = harness(() => json(null, 500));
    expect(await bad.store.decide("not-a-uuid", SLUG, "dismissed", NOW)).toBe(false);
  });

  it("latestFor reads the newest row of this tenant and location, whatever its state", async () => {
    const h = harness((req) => tenantLookup(req) ?? json(row({ state: "dismissed" })));
    expect(await h.store.latestFor(SLUG, "loc-1")).toMatchObject({ id: ITEM_ID, state: "dismissed" });
    const read = h.requests.at(-1)!;
    expect(read.params.get("tenant_id")).toBe(`eq.${TENANT_ID}`);
    expect(read.params.get("location_id")).toBe("eq.loc-1");
    expect(read.params.get("state")).toBeNull();
    expect(read.params.get("order")).toBe("opened_at.desc");
    expect(read.params.get("limit")).toBe("1");
  });

  it("history reads this tenant's rows for the location in any state, newest first, with each restore's seen", async () => {
    const changes = [{ field: "hours", after: "Mon closed", seen: "c".repeat(64) }];
    const h = harness((req) => tenantLookup(req) ?? json([row({ state: "dismissed", changes })]));
    expect(await h.store.history(SLUG, "loc-1")).toMatchObject([{ id: ITEM_ID, state: "dismissed", changes }]);
    const read = h.requests.at(-1)!;
    expect(read.params.get("tenant_id")).toBe(`eq.${TENANT_ID}`);
    expect(read.params.get("location_id")).toBe("eq.loc-1");
    expect(read.params.get("state")).toBeNull();
    expect(read.params.get("order")).toBe("opened_at.desc");
  });

  it("openItem reads one open row by id and tenant", async () => {
    const h = harness((req) => tenantLookup(req) ?? json(row()));
    expect(await h.store.openItem(ITEM_ID, SLUG)).toMatchObject({ id: ITEM_ID, state: "open" });
    const read = h.requests.at(-1)!;
    expect(read.params.get("id")).toBe(`eq.${ITEM_ID}`);
    expect(read.params.get("tenant_id")).toBe(`eq.${TENANT_ID}`);
    expect(read.params.get("state")).toBe("eq.open");
    expect(await h.store.openItem("nope", SLUG)).toBeNull();
  });

  it("supersede sets superseded and decided_at on an open row only", async () => {
    const h = harness((req) => tenantLookup(req) ?? json({ id: ITEM_ID }));
    await h.store.supersede(ITEM_ID, SLUG, NOW);
    const patch = h.requests.at(-1)!;
    expect(patch).toMatchObject({ method: "PATCH", table: "gbp_drift_items", body: { state: "superseded", decided_at: NOW.toISOString() } });
    expect(patch.params.get("id")).toBe(`eq.${ITEM_ID}`);
    expect(patch.params.get("state")).toBe("eq.open");
    // A row already decided matches nothing: no error, nothing changed.
    await expect(harness((req) => tenantLookup(req) ?? json(null)).store.supersede(ITEM_ID, SLUG, NOW)).resolves.toBeUndefined();
  });
});

describe("postgresDriftItemStore deletes (INV-6)", () => {
  it("purges by opened_at, strictly older than the cutoff, and counts the rows", async () => {
    const h = harness(() => json([{ id: ITEM_ID }]));
    expect(await h.store.purgeOpenedBefore(NOW)).toBe(1);
    expect(h.requests[0]).toMatchObject({ method: "DELETE", table: "gbp_drift_items" });
    expect(h.requests[0]!.params.get("opened_at")).toBe(`lt.${NOW.toISOString()}`);
  });

  it("deletes one tenant's items, or one location's, never without the tenant", async () => {
    const h = harness((req) => tenantLookup(req) ?? json([{ id: ITEM_ID }]));
    await h.store.deleteFor(SLUG, "loc-1");
    await h.store.deleteFor(SLUG);
    const deletes = h.requests.filter((r) => r.method === "DELETE");
    expect(deletes.map((r) => [r.params.get("tenant_id"), r.params.get("location_id")])).toEqual([
      [`eq.${TENANT_ID}`, "eq.loc-1"],
      [`eq.${TENANT_ID}`, null],
    ]);
  });

  it("keeps `restores` through the row", async () => {
    const changes = [{ field: "phone" as const, after: "+13135550100", restores: true as const }];
    const h = harness((req) => tenantLookup(req) ?? json(row({ changes })));
    expect((await h.store.open({ ...input, changes })).changes).toEqual(changes);
    expect((h.requests.find((r) => r.method === "POST")!.body as { changes: unknown }).changes).toEqual(changes);
  });
});

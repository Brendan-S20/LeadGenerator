import { describe, expect, it } from "vitest";
import { createDbClient } from "./client";
import { DbError } from "./errors";
import { fakeDb } from "./fake";
import { INDEX_APPROVAL_EVENTS_TABLE, NOT_APPROVED } from "./indexing";
import { postgresIndexing } from "./indexing-postgres";
import { pgHelpersOf, postgresDb } from "./postgres";

/**
 * Issue #41: the index approval adapter against a scripted PostgREST, the
 * way postgres.test.ts proves every other table's request shapes. The real
 * columns and trigger are 0057's, proven when it is applied.
 */

const ENV = { SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test_only_0123456789" };
const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const AT = new Date("2026-11-10T20:00:00.000Z");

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
  const db = postgresDb({ client, logger: () => undefined });
  const helpers = pgHelpersOf(db);
  if (!helpers) throw new Error("the adapter registers its helpers");
  return { table: postgresIndexing(helpers), requests };
}

const tenantLookup = (req: Req): Response | null => (req.table === "tenants" && req.method === "GET" && req.params.get("select") === "id" ? json([{ id: TENANT_ID }]) : null);

describe("postgresIndexing", () => {
  it("pgHelpersOf answers null for a Db that is not the adapter", () => {
    expect(pgHelpersOf(fakeDb())).toBeNull();
  });

  it("state reads the two columns by slug: both set is approved, either null is not", async () => {
    let row: Record<string, unknown> | null = { index_approved_at: "2026-11-10T20:00:00+00:00", index_approved_by: "operator:op_1" };
    const h = harness((req) => (req.table === "tenants" ? json(row) : json(null, 404)));
    expect(await h.table.state("alpha-roofing")).toEqual({ approvedAt: AT.toISOString(), approvedBy: "operator:op_1" });
    expect(h.requests[0]?.params.get("slug")).toBe("eq.alpha-roofing");
    expect(h.requests[0]?.params.get("select")).toBe("index_approved_at,index_approved_by");
    row = { index_approved_at: null, index_approved_by: null };
    expect(await h.table.state("alpha-roofing")).toEqual(NOT_APPROVED);
    row = null;
    expect(await h.table.state("nobody")).toEqual(NOT_APPROVED);
  });

  it("approve patches the tenant row by id and inserts one approve row with the paths; revoke clears and inserts with the reason", async () => {
    const h = harness((req) => tenantLookup(req) ?? json([]));
    await h.table.approve("alpha-roofing", { actor: "operator:op_1", paths: ["/", "/about"], at: AT });
    const [, patch, insert] = h.requests;
    expect(patch).toMatchObject({ method: "PATCH", table: "tenants", body: { index_approved_at: AT.toISOString(), index_approved_by: "operator:op_1" } });
    expect(patch?.params.get("id")).toBe(`eq.${TENANT_ID}`);
    expect(insert).toMatchObject({
      method: "POST",
      table: INDEX_APPROVAL_EVENTS_TABLE,
      body: { tenant_id: TENANT_ID, action: "approve", actor: "operator:op_1", paths: ["/", "/about"], reason: null, at: AT.toISOString() },
    });

    await h.table.revoke("alpha-roofing", { actor: "takedown:req_1", reason: "takedown_request", at: AT });
    const [, , , , revokePatch, revokeInsert] = h.requests;
    expect(revokePatch).toMatchObject({ method: "PATCH", table: "tenants", body: { index_approved_at: null, index_approved_by: null } });
    expect(revokeInsert?.body).toMatchObject({ tenant_id: TENANT_ID, action: "revoke", actor: "takedown:req_1", paths: [], reason: "takedown_request" });
  });

  it("refuses a bad event before any request, and an unknown slug on a write is not_found", async () => {
    const h = harness((req) => (req.table === "tenants" && req.method === "GET" ? json([]) : json([])));
    await expect(h.table.approve("alpha-roofing", { actor: "", paths: ["/"], at: AT })).rejects.toBeInstanceOf(DbError);
    expect(h.requests).toHaveLength(0);
    const err = await h.table.approve("nobody", { actor: "operator:op_1", paths: ["/"], at: AT }).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(DbError);
    expect((err as DbError).kind).toBe("not_found");
  });

  it("events reads the ledger by tenant id, oldest first; an unknown slug has none", async () => {
    const h = harness((req) =>
      tenantLookup(req) ??
      json([
        { action: "approve", actor: "operator:op_1", paths: ["/"], reason: null, at: "2026-11-10T20:00:00+00:00" },
        { action: "revoke", actor: "operator:op_1", paths: [], reason: "operator", at: "2026-11-11T09:00:00+00:00" },
      ]),
    );
    const rows = await h.table.events("alpha-roofing");
    expect(rows.map((r) => [r.slug, r.action, r.reason, r.at])).toEqual([
      ["alpha-roofing", "approve", null, AT.toISOString()],
      ["alpha-roofing", "revoke", "operator", "2026-11-11T09:00:00.000Z"],
    ]);
    expect(h.requests[1]?.params.get("tenant_id")).toBe(`eq.${TENANT_ID}`);
    expect(h.requests[1]?.params.get("order")).toContain("at.asc");
    const none = harness((req) => (req.table === "tenants" ? json([]) : json([])));
    expect(await none.table.events("nobody")).toEqual([]);
  });
});

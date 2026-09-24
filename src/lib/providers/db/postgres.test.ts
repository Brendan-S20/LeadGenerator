/**
 * `postgresDb` against a scripted PostgREST: the real supabase-js client,
 * with `fetch` injected so nothing leaves the process. This proves the
 * request shapes this adapter sends and how it reads responses and errors.
 * It does not prove PostgREST answers that way; the queen's live run does
 * (ADR-0017 test posture).
 */

import { describe, expect, it } from "vitest";
import { createDbClient } from "./client";
import { DbError } from "./errors";
import type { DbLogRecord } from "./log";
import { INTEREST_TABLE, postgresDb } from "./postgres";

const BASE = "https://abcdefghijklmnopqrst.supabase.co";
const ENV = { SUPABASE_URL: BASE, SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test_only_0123456789" };
const ADDRESS = "opted.out@example.com";
const T = "2026-09-23T12:00:00.123456+00:00";
const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SITE_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const EVENT_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

interface Req {
  method: string;
  table: string;
  params: URLSearchParams;
  prefer: string;
  body: unknown;
}

type Handler = (req: Req) => Response;

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(body === null ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

function harness(handler: Handler) {
  const requests: Req[] = [];
  const fetchLogs: DbLogRecord[] = [];
  const opLogs: DbLogRecord[] = [];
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
    return handler(req);
  }) as typeof fetch;
  const client = createDbClient({ env: ENV, fetchImpl, logger: (r) => fetchLogs.push(r), sleep: async () => undefined, maxAttempts: 2 });
  const db = postgresDb({ client, logger: (r) => opLogs.push(r), now: () => new Date("2026-09-23T12:00:00.000Z") });
  return { db, requests, fetchLogs, opLogs };
}

async function caught(promise: Promise<unknown>): Promise<DbError> {
  const error = await promise.then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(DbError);
  return error as DbError;
}

const tenantRaw = (overrides: Record<string, unknown> = {}) => ({
  id: TENANT_ID,
  org_id: "00000000-0000-4000-8000-000000000001",
  slug: "acme-roofing",
  status: "preview",
  business_name: "Acme Roofing",
  city: "Akron",
  vertical: null,
  preview_facts: { displayName: "Acme Roofing" },
  preview_proof: null,
  presentation_seed: null,
  preview_sent_at: null,
  replied_at: null,
  purge_after: T,
  lead_id: null,
  owner_email: null,
  owner_name: null,
  custom_domain: null,
  created_at: T,
  published_at: null,
  closed_at: null,
  ...overrides,
});

const siteRaw = (overrides: Record<string, unknown> = {}) => ({
  id: SITE_ID,
  tenant_id: TENANT_ID,
  version: 1,
  status: "ready",
  channel: "handoff",
  gen_cost_usd: 0.2345,
  gen_ms: 1234,
  started_at: T,
  finished_at: T,
  qa_report: { passed: true },
  last_error: null,
  created_at: T,
  ...overrides,
});

describe("postgresDb: tenants", () => {
  it("maps a row to the app's camelCase shape with normalized timestamps", async () => {
    const { db, requests } = harness(() => json(tenantRaw()));
    const tenant = await db.tenants.getBySlug("acme-roofing");
    expect(tenant).toMatchObject({ id: TENANT_ID, slug: "acme-roofing", businessName: "Acme Roofing", createdAt: "2026-09-23T12:00:00.123Z" });
    expect(requests[0]?.params.get("slug")).toBe("eq.acme-roofing");
    expect(requests[0]?.params.get("select")).not.toContain("share_token");
  });

  it("insert is an ignore-duplicates upsert on slug, born in preview, and reports a collision", async () => {
    const { db, requests } = harness((req) => (req.method === "POST" ? json([]) : json(tenantRaw({ city: "Existing" }))));
    const result = await db.tenants.insert({ orgId: "00000000-0000-4000-8000-000000000001", slug: "acme-roofing", city: "New" });
    expect(result.inserted).toBe(false);
    expect(result.tenant.city).toBe("Existing");
    const post = requests[0];
    expect(post?.prefer).toContain("resolution=ignore-duplicates");
    expect(post?.params.get("on_conflict")).toBe("slug");
    expect(post?.body).toMatchObject({ status: "preview", org_id: "00000000-0000-4000-8000-000000000001" });
  });

  it("listForOps derives generation state from embedded sites and page counts", async () => {
    const { db, requests } = harness(() =>
      json([
        tenantRaw({
          sites: [
            { ...siteRaw({ status: "qa_failed", version: 1, last_error: "gate" }), site_pages: [{ count: 0 }] },
            { ...siteRaw({ status: "ready", version: 2 }), site_pages: [{ count: 5 }] },
          ],
        }),
      ]),
    );
    const [row] = await db.tenants.listForOps();
    expect(row?.generation).toBe("ready");
    expect(row?.readySite?.pageCount).toBe(5);
    expect(row?.latestFailure?.lastError).toBe("gate");
    expect(requests[0]?.params.get("select")).toContain("site_pages(count)");
  });
});

describe("postgresDb: sites", () => {
  it("getReady reads one ready row joined on slug, with pages sorted", async () => {
    const { db, requests } = harness(() =>
      json({
        ...siteRaw(),
        tenants: { slug: "acme-roofing" },
        site_pages: [
          { path: "/b", title: "B", meta: {}, sections: [], rendered_html: "b" },
          { path: "/", title: "Home", meta: {}, sections: [], rendered_html: "home" },
        ],
      }),
    );
    const site = await db.sites.getReady("acme-roofing");
    expect(site?.pages.map((p) => p.path)).toEqual(["/", "/b"]);
    expect(site?.costUsd).toBe(0.2345);
    const params = requests[0]?.params;
    expect(params?.get("tenants.slug")).toBe("eq.acme-roofing");
    expect(params?.get("status")).toBe("eq.ready");
    expect(params?.get("order")).toBe("version.asc");
  });

  it("insertGeneration returns the served site untouched when one exists (insert if absent)", async () => {
    const { db, requests } = harness((req) => (req.table === "tenants" ? json({ id: TENANT_ID }) : json([siteRaw()])));
    const result = await db.sites.insertGeneration("acme-roofing", {
      planJson: {},
      channel: "api",
      costUsd: 1,
      ms: 1,
      startedAt: T,
      finishedAt: T,
      qaReport: {},
      pages: [],
    });
    expect(result).toMatchObject({ inserted: false, site: { id: SITE_ID } });
    expect(requests.every((r) => r.method === "GET")).toBe(true);
  });

  it("completeGeneration filters by tenant as well as id, so another tenant's site matches nothing", async () => {
    const { db, requests } = harness((req) => (req.table === "tenants" ? json({ id: TENANT_ID }) : json(null)));
    const error = await caught(
      db.sites.completeGeneration("acme-roofing", SITE_ID, { planJson: {}, channel: "api", costUsd: 0, ms: 0, startedAt: T, finishedAt: T, qaReport: {}, pages: [] }),
    );
    expect(error.kind).toBe("not_found");
    const lookup = requests.find((r) => r.table === "sites");
    expect(lookup?.params.get("tenant_id")).toBe(`eq.${TENANT_ID}`);
    expect(lookup?.params.get("id")).toBe(`eq.${SITE_ID}`);
  });

  it("an unknown slug is not_found before any sites query", async () => {
    const { db, requests } = harness(() => json(null));
    expect((await caught(db.sites.beginGeneration("nobody-here", { startedAt: T }))).kind).toBe("not_found");
    expect(requests.map((r) => r.table)).toEqual(["tenants"]);
  });
});

describe("postgresDb: subscriptions ledger append", () => {
  it("compare-and-sets on updated_at, and a lost race re-reads before deciding", async () => {
    let reads = 0;
    const ledger = (keys: string[]) => ({ tenant_id: TENANT_ID, processed_event_keys: keys, receipts: [], updated_at: T, tenants: { slug: "acme-roofing" } });
    const { db, requests } = harness((req) => {
      if (req.method === "GET") {
        reads += 1;
        return json(reads === 1 ? ledger(["k0"]) : ledger(["k0", "k1"]));
      }
      return json([]); // the PATCH matched no row: someone else wrote first
    });
    expect(await db.subscriptions.appendProcessedEventKey("acme-roofing", "k1")).toEqual({ appended: false });
    const patch = requests.find((r) => r.method === "PATCH");
    expect(patch?.params.get("updated_at")).toBe(`eq.${T}`);
    expect(patch?.body).toMatchObject({ processed_event_keys: ["k0", "k1"], updated_at: "2026-09-23T12:00:00.124Z" });
  });

  it("upsert writes scalars only, never the ledgers", async () => {
    const { db, requests } = harness((req) =>
      req.table === "tenants"
        ? json({ id: TENANT_ID })
        : json([{ tenant_id: TENANT_ID, state: "claimed", owner_email: null, account_id: null, claimed_at: null, tier: null, started_at: null, billing_anchor_day: null, current_period_end: null, canceled_at: null, published_at: null, active_session_id: null, processed_event_keys: ["k0"], receipts: [], updated_at: T }]),
    );
    const row = await db.subscriptions.upsert("acme-roofing", {
      state: "claimed",
      ownerEmail: null,
      accountId: null,
      claimedAt: null,
      tier: null,
      startedAt: null,
      billingAnchorDay: null,
      currentPeriodEnd: null,
      canceledAt: null,
      publishedAt: null,
      activeSessionId: null,
    });
    expect(row.processedEventKeys).toEqual(["k0"]);
    const post = requests.find((r) => r.method === "POST");
    expect(Object.keys(post?.body as object)).not.toContain("processed_event_keys");
    expect(Object.keys(post?.body as object)).not.toContain("receipts");
  });
});

describe("postgresDb: sessions", () => {
  it("a malformed session id never reaches the database", async () => {
    const { db, requests } = harness(() => json(null));
    expect(await db.sessions.getLive("not-a-uuid")).toBeNull();
    await db.sessions.expire("not-a-uuid");
    expect(requests).toHaveLength(0);
  });

  it("deleteExpired deletes only rows at or past now and returns the count", async () => {
    const { db, requests } = harness(() => json(null, 200, { "content-range": "*/3" }));
    expect(await db.sessions.deleteExpired(new Date("2026-09-23T12:00:00.000Z"))).toEqual({ deleted: 3 });
    expect(requests[0]?.method).toBe("DELETE");
    expect(requests[0]?.params.get("expires_at")).toBe("lte.2026-09-23T12:00:00.000Z");
  });
});

describe("postgresDb: interest (0007)", () => {
  it("writes and lists interest_submissions, newest first", async () => {
    const row = { id: EVENT_ID, business_name: "A", email: "a@example.com", city: null, submitted_at: T };
    const { db, requests } = harness((req) => json(req.method === "POST" ? [row] : [row]));
    expect(INTEREST_TABLE).toBe("interest_submissions");
    const inserted = await db.interest.insert({ id: EVENT_ID, businessName: "A", email: "a@example.com", submittedAt: T });
    expect(inserted).toMatchObject({ businessName: "A", city: null });
    expect(requests[0]?.table).toBe("interest_submissions");
    expect(requests[0]?.prefer).toContain("resolution=ignore-duplicates");
    await db.interest.listForOps();
    expect(requests[1]?.params.get("order")).toBe("submitted_at.desc,id.desc");
  });
});

describe("postgresDb: suppressions (INV-25)", () => {
  it("insert is ignore-duplicates on id, never merge, with the address normalized", async () => {
    const { db, requests } = harness(() => json([{ id: EVENT_ID }]));
    const result = await db.suppressions.insert({ id: EVENT_ID, normalizedEmail: " Opted.Out@Example.com ", reason: "unsubscribe", source: "one_click", occurredAt: T });
    expect(result).toEqual({ inserted: true });
    expect(requests[0]?.prefer).toContain("resolution=ignore-duplicates");
    expect(requests[0]?.prefer).not.toContain("merge");
    expect(requests[0]?.params.get("on_conflict")).toBe("id");
    expect(requests[0]?.body).toMatchObject({ normalized_email: ADDRESS });
  });

  it("exists normalizes the address before asking", async () => {
    const { db, requests } = harness(() => json([{ id: EVENT_ID }]));
    expect(await db.suppressions.existsByNormalizedEmail(" OPTED.OUT@EXAMPLE.COM ")).toBe(true);
    expect(requests[0]?.params.get("normalized_email")).toBe(`eq.${ADDRESS}`);
  });

  it("exists throws on failure, never answers false", async () => {
    const { db } = harness(() => json({ code: "PGRST000", message: "down" }, 503));
    const error = await caught(db.suppressions.existsByNormalizedEmail(ADDRESS));
    expect(error.kind).toBe("upstream");
  });

  it("count reads the exact count from a HEAD request", async () => {
    const { db, requests } = harness(() => json(null, 200, { "content-range": "*/42" }));
    expect(await db.suppressions.count()).toBe(42);
    expect(requests[0]?.method).toBe("HEAD");
    expect(requests[0]?.prefer).toContain("count=exact");
  });

  it("missingIds asks about the caller's ids in chunks and skips non-uuids", async () => {
    const other = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const { db, requests } = harness(() => json([{ id: EVENT_ID }]));
    expect(await db.suppressions.missingIds([EVENT_ID, other, "torn-file"])).toEqual([other, "torn-file"].sort());
    expect(requests).toHaveLength(1);
    expect(requests[0]?.params.get("id")).toBe(`in.(${EVENT_ID},${other})`);
    expect(requests[0]?.params.get("select")).toBe("id");
  });
});

describe("postgresDb: errors carry codes, never row values", () => {
  const leaky = {
    code: "23505",
    message: `duplicate key value violates unique constraint "accounts_email_idx"`,
    details: `Key (lower(email))=(${ADDRESS}) already exists.`,
    hint: ADDRESS,
  };

  it("maps a unique violation to conflict with the constraint name only", async () => {
    const { db, opLogs, fetchLogs } = harness(() => json(leaky, 409));
    const error = await caught(db.accounts.insert({ id: "acct_x", email: ADDRESS }));
    expect(error).toMatchObject({ kind: "conflict", op: "accounts.insert", code: "23505", constraint: "accounts_email_idx", status: 409 });
    for (const surface of [error.message, JSON.stringify(error), String(error.stack), JSON.stringify(opLogs), JSON.stringify(fetchLogs)]) {
      expect(surface).not.toContain("example.com");
    }
    expect(error.cause).toBeUndefined();
  });

  it("maps a CHECK violation whose details quote the failing row", async () => {
    const { db } = harness(() =>
      json({ code: "23514", message: `new row for relation "outbound_suppressions" violates check constraint "outbound_suppressions_source_check"`, details: `Failing row contains (${EVENT_ID}, ${ADDRESS}, unsubscribe, ...).` }, 400),
    );
    const error = await caught(db.suppressions.insert({ id: EVENT_ID, normalizedEmail: ADDRESS, reason: "unsubscribe", source: "BAD", occurredAt: T }));
    expect(error).toMatchObject({ kind: "constraint", constraint: "outbound_suppressions_source_check" });
    expect(error.message).not.toContain(ADDRESS);
    expect(error.message).not.toContain(EVENT_ID);
  });

  it("maps privilege and trigger refusals to refused, quoting no trigger text", async () => {
    const { db } = harness(() => json({ code: "P0001", message: `append-only table outbound_suppressions: UPDATE is not permitted on an existing row (id ${EVENT_ID})` }, 400));
    const error = await caught(db.suppressions.insert({ id: EVENT_ID, normalizedEmail: ADDRESS, reason: "unsubscribe", source: "x", occurredAt: T }));
    expect(error.kind).toBe("refused");
    expect(error.message).not.toContain(EVENT_ID);
  });

  it("maps a gateway 401 to unauthorized and a malformed row to malformed_response without its value", async () => {
    const unauthorized = harness(() => json({ message: "Invalid API key" }, 401));
    expect((await caught(unauthorized.db.accounts.getById("acct_x"))).kind).toBe("unauthorized");

    const malformed = harness(() => json({ id: "acct_x", email: 12345, created_at: T }));
    const error = await caught(malformed.db.accounts.getById("acct_x"));
    expect(error.kind).toBe("malformed_response");
    expect(error.message).toContain("email");
    expect(error.message).not.toContain("12345");
  });

  it("a hung database surfaces as timeout through supabase-js", async () => {
    const fetchImpl = ((_: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)))) as typeof fetch;
    const client = createDbClient({ env: ENV, fetchImpl, timeoutMs: 10, maxAttempts: 1, logger: () => undefined });
    const db = postgresDb({ client, logger: () => undefined });
    expect((await caught(db.tenants.getBySlug("acme-roofing"))).kind).toBe("timeout");
  });
});

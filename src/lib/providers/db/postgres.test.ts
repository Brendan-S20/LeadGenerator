/**
 * `postgresDb` against a scripted PostgREST: the real supabase-js client,
 * with `fetch` injected so nothing leaves the process. This proves the
 * request shapes this adapter sends and how it reads responses and errors.
 * It does not prove PostgREST answers that way; the queen's live run does
 * (ADR-0017 test posture).
 */

import { describe, expect, it } from "vitest";
import { tierById } from "@/lib/providers/billing";
import { createDbClient } from "./client";
import { DbError } from "./errors";
import type { DbLogRecord } from "./log";
import { fakeDb } from "./fake";
import { INTEREST_TABLE, OPS_SIGNIN_FAILURES_TABLE, postgresDb, TRADE_INTAKE_COLUMNS, TRADE_INTAKE_TABLE } from "./postgres";
import { OPS_SIGNIN_FAILURE_WINDOW_MS } from "./rules";
import { ACTION_LOG_CLASSES, OWNED_SLUGS_LIMIT, type ReceiptRow, type SubscriptionFields } from "./types";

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

const SUB_ROW = {
  tenant_id: TENANT_ID,
  state: "claimed",
  owner_email: null,
  account_id: null,
  claimed_at: null,
  tier: null,
  started_at: null,
  billing_anchor_day: null,
  current_period_end: null,
  canceled_at: null,
  published_at: null,
  active_session_id: null,
  live: null,
  processed_event_keys: [],
  receipts: [],
  updated_at: T,
};

const SUB_FIELDS: SubscriptionFields = {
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
  live: null,
};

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

  it("issue #298: writeIfCurrent is one conditional PATCH on the raw updated_at, with the scalars and both ledgers", async () => {
    const { db, requests } = harness((req) => (req.table === "tenants" ? json({ id: TENANT_ID }) : json([{ ...SUB_ROW, state: "past_due", processed_event_keys: ["k0", "k1"] }])));
    const result = await db.subscriptions.writeIfCurrent("acme-roofing", T, { ...SUB_FIELDS, state: "past_due" }, { processedEventKeys: ["k0", "k1", "k1"], receipts: [] });
    expect(result).toMatchObject({ written: true, version: T });
    const patch = requests.find((r) => r.method === "PATCH");
    expect(patch?.params.get("updated_at")).toBe(`eq.${T}`);
    expect(patch?.params.get("tenant_id")).toBe(`eq.${TENANT_ID}`);
    expect(patch?.body).toMatchObject({ state: "past_due", processed_event_keys: ["k0", "k1"], receipts: [], updated_at: "2026-09-23T12:00:00.124Z" });
    expect(requests.filter((r) => r.table === "subscriptions")).toHaveLength(1);
  });

  it("issue #298: writeIfCurrent answers written:false when no row matched the version", async () => {
    const { db } = harness((req) => (req.table === "tenants" ? json({ id: TENANT_ID }) : json([])));
    expect(await db.subscriptions.writeIfCurrent("acme-roofing", T, SUB_FIELDS, { processedEventKeys: [], receipts: [] })).toEqual({ written: false });
  });

  it("issue #298: a first write is an insert that ignores a duplicate, so a second first writer loses", async () => {
    const { db, requests } = harness((req) => (req.table === "tenants" ? json({ id: TENANT_ID }) : json([])));
    expect(await db.subscriptions.writeIfCurrent("acme-roofing", null, SUB_FIELDS, { processedEventKeys: ["k0"], receipts: [] })).toEqual({ written: false });
    const post = requests.find((r) => r.method === "POST");
    expect(post?.prefer).toContain("resolution=ignore-duplicates");
    expect(post?.body).toMatchObject({ tenant_id: TENANT_ID, processed_event_keys: ["k0"] });
  });

  it("issue #298: getVersioned hands back updated_at exactly as PostgREST sent it", async () => {
    const { db } = harness(() => json({ ...SUB_ROW, tenants: { slug: "acme-roofing" } }));
    const got = await db.subscriptions.getVersioned("acme-roofing");
    expect(got.version).toBe(T);
    expect(got.row?.updatedAt).toBe("2026-09-23T12:00:00.123Z");
  });

  it("upsert writes scalars only, never the ledgers", async () => {
    const { db, requests } = harness((req) =>
      req.table === "tenants"
        ? json({ id: TENANT_ID })
        : json([{ ...SUB_ROW, processed_event_keys: ["k0"] }]),
    );
    const row = await db.subscriptions.upsert("acme-roofing", SUB_FIELDS);
    expect(row.processedEventKeys).toEqual(["k0"]);
    const post = requests.find((r) => r.method === "POST");
    expect(Object.keys(post?.body as object)).not.toContain("processed_event_keys");
    expect(Object.keys(post?.body as object)).not.toContain("receipts");
  });

  it("sprint hh, 0018: live is selected, written whole (null included) and read back as stored", async () => {
    for (const live of [true, false, null] as const) {
      const { db, requests } = harness((req) => (req.table === "tenants" ? json({ id: TENANT_ID }) : json([{ ...SUB_ROW, live }])));
      const row = await db.subscriptions.upsert("acme-roofing", { ...SUB_FIELDS, live });
      expect(row.live).toBe(live);
      const post = requests.find((r) => r.method === "POST");
      expect(post?.body).toHaveProperty("live", live);
      expect(post?.params.get("select")).toContain("live");
    }
  });

  it("sprint hh: a missing or non-boolean live flag is refused before any request, never left to the column", async () => {
    for (const live of [undefined, "true", 1]) {
      const { db, requests } = harness(() => json({ id: TENANT_ID }));
      const fields = { ...SUB_FIELDS, live } as unknown as SubscriptionFields;
      expect(await caught(db.subscriptions.upsert("acme-roofing", fields))).toMatchObject({ kind: "invalid_request", op: "subscriptions.upsert" });
      expect(requests).toHaveLength(0);
    }
  });

  it("sprint hh: a row whose live is not a boolean or null fails the read, never reads as a guess", async () => {
    const { db } = harness(() => json({ ...SUB_ROW, live: "yes", tenants: { slug: "acme-roofing" } }));
    expect(await caught(db.subscriptions.getBySlug("acme-roofing"))).toMatchObject({ kind: "malformed_response" });
  });

  it("sprint hh: an invoice.paid receipt appends as parsed (extra keys dropped) and reads back with its own live flag", async () => {
    const invoice = { key: "invoice.paid:in_1", type: "invoice.paid", at: "2026-10-21T12:00:00.000Z", invoiceId: "in_1", amountPaidCents: tierById("growth").priceUsd * 100, currency: "usd", tier: "growth", live: true } as const;
    const checkout = { key: "checkout.completed:cs_test_1:2026-09-21T12:00:00.000Z", type: "checkout.completed", at: "2026-09-21T12:00:00.000Z", tier: "growth", priceUsd: tierById("growth").priceUsd, test: true, live: false } as const;
    const { db, requests } = harness((req) =>
      req.method === "GET" ? json({ tenant_id: TENANT_ID, processed_event_keys: [], receipts: [checkout], updated_at: T, tenants: { slug: "acme-roofing" } }) : json([{ tenant_id: TENANT_ID }]),
    );
    const extra = { ...invoice, customerEmail: "owner@example.com" } as unknown as ReceiptRow;
    expect(await db.subscriptions.appendReceipt("acme-roofing", extra)).toEqual({ appended: true });
    const patch = requests.find((r) => r.method === "PATCH");
    expect(patch?.body).toMatchObject({ receipts: [checkout, invoice] });
    expect(JSON.stringify(patch?.body)).not.toContain("owner@example.com");
  });

  it("sprint hh: a receipt the read could not parse back is refused before any request", async () => {
    const good = { key: "invoice.paid:in_1", type: "invoice.paid", at: "2026-10-21T12:00:00.000Z", invoiceId: "in_1", amountPaidCents: tierById("growth").priceUsd * 100, currency: "usd", tier: null, live: null } as const;
    const bad: unknown[] = [
      { key: "k", type: "checkout.completed", at: T, tier: "growth", priceUsd: tierById("growth").priceUsd, test: true, live: true },
      { ...good, live: undefined },
      { ...good, amountPaidCents: tierById("growth").priceUsd + 0.5 },
      { ...good, amountPaidCents: -1 },
      { ...good, currency: "USD" },
      { ...good, invoiceId: "inv-1" },
      { ...good, at: "yesterday" },
      { ...good, tier: "platinum" },
      { ...good, type: "refund" },
    ];
    for (const receipt of bad) {
      const { db, requests } = harness(() => json({}));
      expect(await caught(db.subscriptions.appendReceipt("acme-roofing", receipt as ReceiptRow))).toMatchObject({ kind: "invalid_request", op: "subscriptions.appendReceipt" });
      expect(requests).toHaveLength(0);
    }
    const { db } = harness((req) =>
      req.method === "GET" ? json({ tenant_id: TENANT_ID, processed_event_keys: [], receipts: [], updated_at: T, tenants: { slug: "acme-roofing" } }) : json([{ tenant_id: TENANT_ID }]),
    );
    expect(await db.subscriptions.appendReceipt("acme-roofing", good)).toEqual({ appended: true });
  });
});

describe("postgresDb: subscriptions.planHeldElsewhere (issue #38)", () => {
  const OTHER_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const PLACE = "ChIJplaceForTestsOnly";

  function scripted(opts: { placeId: string | null; byEmail: boolean; twins: string[]; heldTwins: boolean }) {
    return harness((req) => {
      if (req.table === "tenants" && req.params.has("slug")) return json({ id: TENANT_ID, place_id: opts.placeId });
      if (req.table === "tenants" && req.params.has("place_id")) return json(opts.twins.map((id) => ({ id })));
      if (req.table === "subscriptions" && req.params.has("owner_email")) return json(opts.byEmail ? [{ tenant_id: OTHER_ID }] : []);
      if (req.table === "subscriptions" && req.params.has("tenant_id")) return json(opts.heldTwins ? [{ tenant_id: OTHER_ID }] : []);
      return json({ message: "unexpected" }, 500);
    });
  }

  it("by owner email: the normalized address, a held state, never the slug's own row; answers yes or no only", async () => {
    const { db, requests } = scripted({ placeId: null, byEmail: true, twins: [], heldTwins: false });
    expect(await db.subscriptions.planHeldElsewhere("acme-roofing", ["  Owner@Acme.TEST "])).toBe(true);
    const read = requests.find((r) => r.table === "subscriptions")!;
    expect(read.method).toBe("GET");
    expect(read.params.get("owner_email")).toBe("eq.owner@acme.test");
    expect(read.params.get("state")).toBe("in.(active,past_due)");
    expect(read.params.get("tenant_id")).toBe(`neq.${TENANT_ID}`);
    expect(read.params.get("select")).toBe("tenant_id");
    expect(read.params.get("limit")).toBe("1");
  });

  it("by place id: only when this tenant has one, and only another tenant with the same id and a held plan", async () => {
    let h = scripted({ placeId: PLACE, byEmail: false, twins: [OTHER_ID], heldTwins: true });
    expect(await h.db.subscriptions.planHeldElsewhere("acme-roofing", ["owner@acme.test"])).toBe(true);
    const twins = h.requests.find((r) => r.table === "tenants" && r.params.has("place_id"))!;
    expect(twins.params.get("place_id")).toBe(`eq.${PLACE}`);
    expect(twins.params.get("id")).toBe(`neq.${TENANT_ID}`);
    const held = h.requests.filter((r) => r.table === "subscriptions").at(-1)!;
    expect(held.params.get("tenant_id")).toBe(`in.(${OTHER_ID})`);
    expect(held.params.get("state")).toBe("in.(active,past_due)");

    h = scripted({ placeId: PLACE, byEmail: false, twins: [OTHER_ID], heldTwins: false });
    expect(await h.db.subscriptions.planHeldElsewhere("acme-roofing", [])).toBe(false);
    h = scripted({ placeId: PLACE, byEmail: false, twins: [], heldTwins: true });
    expect(await h.db.subscriptions.planHeldElsewhere("acme-roofing", [])).toBe(false);
  });

  it("no place id on this tenant: the place rule is never asked", async () => {
    const { db, requests } = scripted({ placeId: null, byEmail: false, twins: [OTHER_ID], heldTwins: true });
    expect(await db.subscriptions.planHeldElsewhere("acme-roofing", ["owner@acme.test", ""])).toBe(false);
    expect(requests.some((r) => r.params.has("place_id"))).toBe(false);
    expect(requests.filter((r) => r.params.has("owner_email"))).toHaveLength(1);
  });
});

describe("postgresDb: subscriptions.slugsOwnedBy (issue #85)", () => {
  it("one read by the normalized owner address, slugs only, capped, sorted and deduplicated", async () => {
    const { db, requests } = harness((req) =>
      req.table === "subscriptions"
        ? json([{ tenants: { slug: "zz-roofing" } }, { tenants: { slug: "aa-roofing" } }, { tenants: { slug: "aa-roofing" } }])
        : json({ message: "unexpected" }, 500),
    );
    expect(await db.subscriptions.slugsOwnedBy("  Owner@Acme.TEST ")).toEqual(["aa-roofing", "zz-roofing"]);
    expect(requests).toHaveLength(1);
    const read = requests[0]!;
    expect(read.method).toBe("GET");
    expect(read.params.get("owner_email")).toBe("eq.owner@acme.test");
    expect(read.params.get("select")).toBe("tenants!inner(slug)");
    expect(read.params.get("limit")).toBe(String(OWNED_SLUGS_LIMIT));
  });

  it("an empty address never reaches the database", async () => {
    const { db, requests } = harness(() => json({ message: "unexpected" }, 500));
    expect(await db.subscriptions.slugsOwnedBy("   ")).toEqual([]);
    expect(requests).toHaveLength(0);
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
    const row = { id: EVENT_ID, business_name: "A", email: "a@example.com", city: null, state: "TX", submitted_at: T };
    const { db, requests } = harness((req) => json(req.method === "POST" ? [row] : [row]));
    expect(INTEREST_TABLE).toBe("interest_submissions");
    const inserted = await db.interest.insert({ id: EVENT_ID, businessName: "A", email: "a@example.com", state: "TX", submittedAt: T });
    expect(inserted).toMatchObject({ businessName: "A", city: null, state: "TX" });
    expect((requests[0]?.body as { state?: string }).state).toBe("TX");
    expect(requests[0]?.params.get("select")?.split(",")).toContain("state");
    expect(requests[0]?.table).toBe("interest_submissions");
    expect(requests[0]?.prefer).toContain("resolution=ignore-duplicates");
    await db.interest.listForOps();
    expect(requests[1]?.params.get("order")).toBe("submitted_at.desc,id.desc");
  });
});

describe("postgresDb: request retention (issue #39, 0034)", () => {
  const CUT = "2026-04-21T04:45:00.000Z";

  it("canDelete sends one delete that matches no row, and answers false on 42501 only", async () => {
    const ok = harness(() => json(null, 204));
    expect(await ok.db.tradeIntake.canDelete()).toBe(true);
    expect(ok.requests).toHaveLength(1);
    expect(ok.requests[0]).toMatchObject({ method: "DELETE", table: TRADE_INTAKE_TABLE });
    expect(ok.requests[0]?.params.get("id")).toBe("eq.00000000-0000-0000-0000-000000000000");
    const refused = harness(() => json({ code: "42501", message: "permission denied for table interest_submissions" }, 403));
    expect(await refused.db.interest.canDelete()).toBe(false);
    const down = harness(() => json({ message: "Invalid API key" }, 401));
    expect((await caught(down.db.interest.canDelete())).kind).toBe("unauthorized");
  });

  it("purgeSubmittedBefore deletes past-cutoff rows by id, keeps a paying customer's, and returns counts only", async () => {
    const { db, requests } = harness((req) => {
      if (req.method === "GET" && req.table === INTEREST_TABLE) {
        return json([
          { id: EVENT_ID, email: "old@example.com" },
          { id: SITE_ID, email: " Paid@Example.com" },
        ]);
      }
      if (req.method === "GET" && req.table === "subscriptions") return json([{ owner_email: "paid@example.com" }]);
      if (req.method === "DELETE") return json(null, 200, { "content-range": "*/1" });
      return json({ message: "unexpected" }, 500);
    });
    expect(await db.interest.purgeSubmittedBefore(CUT)).toEqual({ deleted: 1, kept: 1 });
    expect(requests.map((r) => [r.method, r.table])).toEqual([
      ["GET", INTEREST_TABLE],
      ["GET", "subscriptions"],
      ["DELETE", INTEREST_TABLE],
    ]);
    const [list, subs, del] = requests;
    expect(list?.params.get("submitted_at")).toBe(`lt.${CUT}`);
    expect(subs?.params.get("owner_email")).toContain("paid@example.com");
    expect(subs?.params.get("owner_email")).toContain("old@example.com");
    expect(subs?.params.get("state")).toBe("in.(active,past_due,canceled)");
    expect(del?.params.get("id")).toBe(`in.(${EVENT_ID})`);
    expect(del?.params.get("submitted_at")).toBe(`lt.${CUT}`);
    expect(del?.prefer).toContain("count=exact");
  });

  it("nothing past the cutoff: one read, no delete", async () => {
    const { db, requests } = harness(() => json([]));
    expect(await db.tradeIntake.purgeSubmittedBefore(CUT)).toEqual({ deleted: 0, kept: 0 });
    expect(requests.map((r) => r.method)).toEqual(["GET"]);
  });

  it("a cutoff that is not a time never reaches the database", async () => {
    const { db, requests } = harness(() => json([]));
    expect((await caught(db.interest.purgeSubmittedBefore("not a time"))).kind).toBe("invalid_request");
    expect(requests).toHaveLength(0);
  });
});

describe("postgresDb: tradeIntake (0028)", () => {
  it("writes and lists trade_intake_requests, newest first, every column mapped", async () => {
    const row = {
      id: EVENT_ID,
      business_name: "Lakeshore Roofing",
      trade: "roofing",
      website: null,
      owner_name: "Sam Ortiz",
      email: "sam@example.com",
      phone: "6165550199",
      accepts_texts: true,
      city: "Holland",
      state: "MI",
      towns: ["Zeeland"],
      services: ["Roof repair"],
      hours: null,
      emergency: null,
      license: "2102000123",
      street: "412 Lake St",
      notes: null,
      consent_email: true,
      submitted_at: T,
    };
    const { db, requests } = harness(() => json([row]));
    expect(TRADE_INTAKE_TABLE).toBe("trade_intake_requests");
    const inserted = await db.tradeIntake.insert({
      id: EVENT_ID,
      businessName: "Lakeshore Roofing",
      trade: "roofing",
      website: null,
      ownerName: "Sam Ortiz",
      email: "sam@example.com",
      phone: "6165550199",
      acceptsTexts: true,
      city: "Holland",
      state: "MI",
      towns: ["Zeeland"],
      services: ["Roof repair"],
      hours: null,
      emergency: null,
      license: "2102000123",
      street: "412 Lake St",
      notes: null,
      consentEmail: true,
      submittedAt: T,
    });
    expect(inserted).toMatchObject({ businessName: "Lakeshore Roofing", ownerName: "Sam Ortiz", consentEmail: true, submittedAt: "2026-09-23T12:00:00.123Z" });
    expect(requests[0]?.table).toBe("trade_intake_requests");
    expect(requests[0]?.prefer).toContain("resolution=ignore-duplicates");
    // 0069: a normal request never names is_test, and the insert reads back without it, so /start works before 0069 is applied.
    const beforeFunnel = TRADE_INTAKE_COLUMNS.filter((c) => c !== "is_test");
    expect(Object.keys(requests[0]?.body as object).sort()).toEqual([...beforeFunnel].sort());
    expect(requests[0]?.params.get("select")?.split(",")).toEqual([...beforeFunnel]);
    await db.tradeIntake.listForOps();
    expect(requests[1]?.params.get("order")).toBe("submitted_at.desc,id.desc");
    expect(requests[1]?.params.get("select")?.split(",")).toEqual([...TRADE_INTAKE_COLUMNS]);
  });

  it("writes is_test only for a test request, and reads it back (0069)", async () => {
    const base = {
      id: EVENT_ID, business_name: "Test Roofing", trade: "roofing", website: null, owner_name: "T", email: "t@example.com", phone: "6165550199",
      accepts_texts: false, city: "Holland", state: null, towns: [], services: ["Roof repair"], hours: null, emergency: null, license: null, street: null, notes: null,
      consent_email: true, submitted_at: T,
    };
    const { db, requests } = harness(() => json([{ ...base, is_test: true }]));
    const input = {
      id: EVENT_ID, businessName: "Test Roofing", trade: "roofing", website: null, ownerName: "T", email: "t@example.com", phone: "6165550199",
      acceptsTexts: false, city: "Holland", state: null, towns: [], services: ["Roof repair"], hours: null, emergency: null, license: null, street: null, notes: null,
      consentEmail: true, submittedAt: T,
    };
    const row = await db.tradeIntake.insert({ ...input, isTest: true });
    expect(requests[0]?.body).toMatchObject({ is_test: true });
    expect(row.isTest).toBe(true);
  });

  it("writes tenants.intake_request_id only when a request is named (0069)", async () => {
    const tenant = { id: EVENT_ID, org_id: EVENT_ID, slug: "acme-roofing", status: "preview" };
    const { db, requests } = harness(() => json([tenant]));
    await db.tenants.insert({ orgId: EVENT_ID, slug: "acme-roofing" }).catch(() => undefined);
    await db.tenants.insert({ orgId: EVENT_ID, slug: "acme-roofing", intakeRequestId: "2b8f3c1e-0000-4000-8000-000000000001" }).catch(() => undefined);
    expect(requests[0]?.body).not.toHaveProperty("intake_request_id");
    expect(requests[1]?.body).toMatchObject({ intake_request_id: "2b8f3c1e-0000-4000-8000-000000000001" });
    // Never read back: the tenant column list is unchanged, so tenant reads work before 0069.
    expect(requests[1]?.params.get("select")).not.toContain("intake_request_id");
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

describe("postgresDb: opsSigninFailures (INV-28 clauses 4 and 5)", () => {
  const NOW = new Date("2026-09-23T12:00:00.000Z");

  it("exposes the same three methods as the fake, each insert and sweep taking no argument", () => {
    const { db } = harness(() => json(null));
    for (const impl of [db, fakeDb()]) {
      expect(Object.keys(impl.opsSigninFailures).sort(), impl.kind).toEqual(["countSince", "deleteExpired", "insert"]);
      expect(impl.opsSigninFailures.insert.length, impl.kind).toBe(0);
      expect(impl.opsSigninFailures.deleteExpired.length, impl.kind).toBe(0);
    }
    expect(OPS_SIGNIN_FAILURES_TABLE).toBe("ops_signin_failures");
  });

  it("countSince is an exact-count HEAD with an at-or-after filter, so a row exactly at the instant counts", async () => {
    const { db, requests } = harness(() => json(null, 200, { "content-range": "*/7" }));
    expect(await db.opsSigninFailures.countSince(NOW)).toBe(7);
    expect(requests).toHaveLength(1);
    const req = requests[0];
    expect(req?.table).toBe("ops_signin_failures");
    expect(req?.method).toBe("HEAD");
    expect(req?.prefer).toContain("count=exact");
    expect(req?.params.get("failed_at")).toBe("gte.2026-09-23T12:00:00.000Z");
    expect(req?.params.get("select")).toBe("id");
    expect([...req!.params.keys()].sort()).toEqual(["failed_at", "select"]);
  });

  it("the fake agrees on the boundary: a row exactly at since counts, a millisecond before does not", async () => {
    const fake = fakeDb({ seed: { opsSigninFailures: [{ failedAt: "2026-09-23T11:59:59.999Z" }, { failedAt: NOW.toISOString() }] } });
    expect(await fake.opsSigninFailures.countSince(NOW)).toBe(1);
  });

  it("insert posts an empty object: no column, no query parameter, no value from any caller", async () => {
    const { db, requests } = harness(() => new Response(null, { status: 201 }));
    await db.opsSigninFailures.insert();
    expect(requests).toHaveLength(1);
    const req = requests[0];
    expect(req?.table).toBe("ops_signin_failures");
    expect(req?.method).toBe("POST");
    expect(req?.body).toEqual({});
    expect([...req!.params.keys()]).toEqual([]);
    expect(req?.prefer).not.toContain("resolution=");
    // The contract admits no argument at all; this line must not compile.
    // @ts-expect-error insert takes nothing
    void (() => db.opsSigninFailures.insert("an attempted passphrase"));
  });

  it("deleteExpired deletes only rows strictly older than the provider's 24 hour horizon", async () => {
    const { db, requests } = harness(() => new Response(null, { status: 204 }));
    await db.opsSigninFailures.deleteExpired();
    expect(requests).toHaveLength(1);
    const req = requests[0];
    expect(req?.table).toBe("ops_signin_failures");
    expect(req?.method).toBe("DELETE");
    const horizon = new Date(NOW.getTime() - OPS_SIGNIN_FAILURE_WINDOW_MS).toISOString();
    expect(horizon).toBe("2026-09-22T12:00:00.000Z");
    expect(req?.params.get("failed_at")).toBe(`lt.${horizon}`);
    expect([...req!.params.keys()]).toEqual(["failed_at"]);
    // @ts-expect-error the horizon is the provider's constant, not a parameter
    void (() => db.opsSigninFailures.deleteExpired(new Date()));
  });

  it("the fake cuts at the same horizon: a row exactly on it is kept, a millisecond older is deleted", async () => {
    const fake = fakeDb({
      now: () => NOW,
      seed: { opsSigninFailures: [{ failedAt: "2026-09-22T11:59:59.999Z" }, { failedAt: "2026-09-22T12:00:00.000Z" }] },
    });
    await fake.opsSigninFailures.deleteExpired();
    expect(fake.counts().opsSigninFailures).toBe(1);
    expect(await fake.opsSigninFailures.countSince(new Date("2026-09-22T12:00:00.000Z"))).toBe(1);
  });

  it("a count failure throws after retries and never answers zero (clause 4: refuse closed)", async () => {
    const { db, requests, opLogs } = harness(() => json({ code: "PGRST000", message: "down" }, 503));
    const error = await caught(db.opsSigninFailures.countSince(NOW));
    expect(error).toMatchObject({ kind: "upstream", op: "opsSigninFailures.countSince", status: 503 });
    expect(requests).toHaveLength(2);
    expect(opLogs.at(-1)).toMatchObject({ event: "db.error", op: "opsSigninFailures.countSince", errorKind: "upstream" });
  });

  it("a response without a count is malformed, never zero", async () => {
    const { db } = harness(() => json(null, 200));
    const error = await caught(db.opsSigninFailures.countSince(NOW));
    expect(error).toMatchObject({ kind: "malformed_response", op: "opsSigninFailures.countSince" });
  });

  it("an invalid since is invalid_request before any request, in both implementations", async () => {
    const { db, requests } = harness(() => json(null, 200, { "content-range": "*/0" }));
    for (const impl of [db, fakeDb()]) {
      const error = await caught(impl.opsSigninFailures.countSince(new Date(Number.NaN)));
      expect(error, impl.kind).toMatchObject({ kind: "invalid_request", op: "opsSigninFailures.countSince" });
    }
    expect(requests).toHaveLength(0);
  });

  it("an insert failure throws and is sent once, never retried into a double count", async () => {
    const { db, requests } = harness(() => json({ code: "PGRST000", message: "down" }, 503));
    const error = await caught(db.opsSigninFailures.insert());
    expect(error).toMatchObject({ kind: "upstream", op: "opsSigninFailures.insert" });
    expect(requests).toHaveLength(1);
  });

  it("a refused privilege or missing table surfaces with its code and no upstream text", async () => {
    const refused = harness(() => json({ code: "42501", message: "permission denied for table ops_signin_failures" }, 403));
    const error = await caught(refused.db.opsSigninFailures.insert());
    expect(error).toMatchObject({ kind: "refused", code: "42501" });
    expect(error.message).not.toContain("permission denied");

    const missing = harness(() => json({ code: "PGRST205", message: "Could not find the table 'public.ops_signin_failures'" }, 404));
    const gone = await caught(missing.db.opsSigninFailures.countSince(NOW));
    expect(gone).toMatchObject({ kind: "invalid_request", code: "PGRST205" });
    expect(gone.message).not.toContain("Could not find");
  });

  it("a delete failure throws rather than passing silently", async () => {
    const { db } = harness(() => json({ message: "Invalid API key" }, 401));
    expect((await caught(db.opsSigninFailures.deleteExpired())).kind).toBe("unauthorized");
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

describe("postgresDb: magicLinkUses (0015)", () => {
  const HASH = "c".repeat(64);
  const EXPIRES = "2026-09-23T12:15:00.000Z";

  it("one POST: INSERT ... ON CONFLICT (token_hash) DO NOTHING RETURNING token_hash, and a returned row is a first use", async () => {
    const { db, requests } = harness(() => json([{ token_hash: HASH }], 201));
    expect(await db.magicLinkUses.consume(HASH, EXPIRES)).toBe(true);
    expect(requests).toHaveLength(1);
    const post = requests[0]!;
    expect(post.method).toBe("POST");
    expect(post.table).toBe("magic_link_uses");
    expect(post.prefer).toContain("resolution=ignore-duplicates");
    expect(post.prefer).toContain("return=representation");
    expect(post.params.get("on_conflict")).toBe("token_hash");
    expect(post.params.get("select")).toBe("token_hash");
    // Only the digest and its expiry: used_at is the column default.
    expect(post.body).toEqual({ token_hash: HASH, expires_at: EXPIRES });
  });

  it("no row back is a later use (the conflict did nothing)", async () => {
    const { db } = harness(() => json([], 201));
    expect(await db.magicLinkUses.consume(HASH, EXPIRES)).toBe(false);
  });

  it("a returned row that is not this digest, or two rows, is malformed_response, never a use", async () => {
    await expect(harness(() => json([{ token_hash: "d".repeat(64) }], 201)).db.magicLinkUses.consume(HASH, EXPIRES)).rejects.toMatchObject({ kind: "malformed_response" });
    await expect(harness(() => json([{ token_hash: HASH }, { token_hash: HASH }], 201)).db.magicLinkUses.consume(HASH, EXPIRES)).rejects.toMatchObject({
      kind: "malformed_response",
    });
  });

  it("a malformed digest or expiry sends nothing; no log line carries the digest", async () => {
    const { db, requests, fetchLogs, opLogs } = harness(() => json([{ token_hash: HASH }], 201));
    await expect(db.magicLinkUses.consume("C".repeat(64), EXPIRES)).rejects.toMatchObject({ kind: "invalid_request" });
    await expect(db.magicLinkUses.consume(HASH, "later")).rejects.toMatchObject({ kind: "invalid_request" });
    expect(requests).toHaveLength(0);
    await db.magicLinkUses.consume(HASH, EXPIRES);
    expect(JSON.stringify([...fetchLogs, ...opLogs])).not.toContain(HASH);
  });

  it("a 503 is retried under the ignore-duplicates POST; a retry after a landed first attempt reads as a use (fail closed)", async () => {
    let n = 0;
    const { db, requests } = harness(() => (++n === 1 ? json({ message: "unavailable" }, 503) : json([], 201)));
    expect(await db.magicLinkUses.consume(HASH, EXPIRES)).toBe(false);
    expect(requests).toHaveLength(2);
  });
});

describe("postgresDb: sitePhotoActions.listForOps (INV-8 O6)", () => {
  it("selects exactly id, class, performed_at and the slug, unnotified rows of every class before the cutoff, oldest first (W2)", async () => {
    const { db, requests } = harness(() =>
      json([{ id: EVENT_ID, class: "site_photos", performed_at: T, tenants: { slug: "acme-roofing" } }]),
    );
    const rows = await db.sitePhotoActions.listForOps({ unnotified: true, performedBefore: "2026-09-25T00:00:00Z" });
    expect(rows).toEqual([{ id: EVENT_ID, slug: "acme-roofing", class: "site_photos", performedAt: "2026-09-23T12:00:00.123Z" }]);
    const get = requests[0]!;
    expect(get.method).toBe("GET");
    expect(get.table).toBe("action_log");
    expect(get.params.get("select")).toBe("id,class,performed_at,tenants!inner(slug)");
    // W2: no class filter at all. INV-2 and O6 cover every action_log row.
    expect(get.params.get("class")).toBeNull();
    expect(get.params.get("notified_at")).toBe("is.null");
    expect(get.params.get("performed_at")).toBe("lt.2026-09-25T00:00:00.000Z");
    expect(get.params.get("order")).toBe("performed_at.asc,id.asc");
    // Never the payload, the action label or the grant.
    expect(get.params.get("select")).not.toMatch(/payload|action,|consent_grant_id|tenant_id/);
  });

  it("W2: parses a row of every class in ACTION_LOG_CLASSES, and fails loudly on a class the list lacks", async () => {
    const all = ACTION_LOG_CLASSES.map((cls, i) => ({ id: `${EVENT_ID.slice(0, -1)}${i}`, class: cls, performed_at: T, tenants: { slug: "acme-roofing" } }));
    const { db } = harness(() => json(all));
    const rows = await db.sitePhotoActions.listForOps({ unnotified: true, performedBefore: "2026-09-25T00:00:00Z" });
    expect(rows.map((r) => r.class)).toEqual([...ACTION_LOG_CLASSES]);
    for (const row of rows) expect(Object.keys(row).sort()).toEqual(["class", "id", "performedAt", "slug"]);
    // A new enum value the list does not know is never silently dropped.
    const unknown = harness(() => json([{ id: EVENT_ID, class: "gbp_qa", performed_at: T, tenants: { slug: "acme-roofing" } }]));
    await expect(unknown.db.sitePhotoActions.listForOps({ unnotified: true, performedBefore: "2026-09-25T00:00:00Z" })).rejects.toMatchObject({
      kind: "malformed_response",
    });
  });

  it("a malformed cutoff or filter sends nothing", async () => {
    const { db, requests } = harness(() => json([]));
    await expect(db.sitePhotoActions.listForOps({ unnotified: true, performedBefore: "yesterday" })).rejects.toMatchObject({ kind: "invalid_request" });
    await expect(db.sitePhotoActions.listForOps({ unnotified: false as never, performedBefore: "2026-09-25T00:00:00Z" })).rejects.toMatchObject({
      kind: "invalid_request",
    });
    expect(requests).toHaveLength(0);
  });
});

describe("postgresDb: factCorrections verified source names (issue #40, 0031)", () => {
  const correctionRaw = (id: string, source: string | null) => ({
    id,
    facts_version: "a".repeat(64),
    fields: ["practiceArea"],
    note: "x",
    reported_by: "acct_1",
    reported_at: T,
    resolved_at: T,
    resolved_by: "Old Hand",
    resolution: "facts_updated",
    verified_source: source,
    tenants: { slug: "acme-roofing" },
  });
  const LEGACY: [string, string][] = [
    ["State Bar of Michigan directory", "State bar directory"],
    ["DIFS licence lookup", "State insurance regulator lookup"],
    ["LARA", "State licensing agency lookup"],
  ];

  it("reads a row stored with a legacy Michigan name as the state-neutral name", async () => {
    const raws = LEGACY.map(([old], i) => correctionRaw(`dddddddd-dddd-4ddd-8ddd-00000000000${i}`, old));
    raws.push(correctionRaw("dddddddd-dddd-4ddd-8ddd-000000000009", "SEC adviser search"));
    const { db } = harness(() => json(raws));
    const rows = await db.factCorrections.listBySlug("acme-roofing");
    expect(rows.map((r) => r.verifiedSource)).toEqual([...LEGACY.map(([, now]) => now), "SEC adviser search"]);
  });

  it("refuses a stored name outside 0031's CHECK, and sends no write for a legacy name", async () => {
    const bad = harness(() => json([correctionRaw("dddddddd-dddd-4ddd-8ddd-000000000001", "Google")]));
    await expect(bad.db.factCorrections.listBySlug("acme-roofing")).rejects.toMatchObject({ kind: "malformed_response" });
    const { db, requests } = harness(() => json([]));
    for (const [old] of LEGACY) {
      const act = { resolvedBy: "Brendan North", resolvedAt: "2026-10-01T10:00:00.000Z", resolution: "facts_updated" as const, verifiedSource: old as never };
      await expect(db.factCorrections.resolve("acme-roofing", "dddddddd-dddd-4ddd-8ddd-000000000001", act)).rejects.toMatchObject({ kind: "invalid_request" });
    }
    expect(requests).toHaveLength(0);
  });
});

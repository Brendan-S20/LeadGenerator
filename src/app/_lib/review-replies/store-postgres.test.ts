import { afterEach, describe, expect, it, vi } from "vitest";
import { setStoreDbForTests } from "@/app/_lib/data-backend";
import { createDbClient } from "@/lib/providers/db/client";
import { fakeDb } from "@/lib/providers/db/fake";
import { pgHelpersOf, postgresDb } from "@/lib/providers/db/postgres";
import type { Db } from "@/lib/providers/db";
import { replyGrantEndedIn } from "./past-grant";
import { memoryReviewRepliesStore, type ReviewReplyRow } from "./store";
import { postgresReviewRepliesStore, REVIEW_REPLIES_TABLE } from "./store-postgres";
import { installReplyWiringForTests, replyWiring } from "./wiring";

/**
 * Issue #69: the postgres reply store against a scripted PostgREST, and how
 * `replyWiring` picks a store. The columns are 0053's (not applied);
 * `store.pg.test.ts` proves them on a scratch cluster. No request leaves the
 * process.
 */

const ENV = { SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test_only_0123456789" };
const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONNECTION_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const SLUG = "alpha-plumbing";
const AT = "2026-11-12T03:00:00.000Z";

const ROW: ReviewReplyRow = {
  reviewId: "r1",
  tenantSlug: SLUG,
  connectionId: CONNECTION_ID,
  status: "drafted",
  text: "Thank you for the review.",
  source: "template",
  ownerEdited: false,
  approvedBy: null,
  approvedAt: null,
  approvedTextHash: null,
  publishedAt: null,
  actionLogId: null,
  createdAt: AT,
  updatedAt: AT,
};

const COLUMNS = {
  connection_id: CONNECTION_ID,
  draft: ROW.text,
  status: "drafted",
  draft_source: "template",
  owner_edited: false,
  approved_by: null,
  approved_at: null,
  approved_text_hash: null,
  published_at: null,
  action_log_id: null,
  created_at: AT,
  updated_at: AT,
};

/** A row as PostgREST answers it. */
const raw = (patch: Record<string, unknown> = {}) => ({ review_id: "r1", ...COLUMNS, created_at: "2026-11-12T03:00:00+00:00", updated_at: "2026-11-12T03:00:00+00:00", ...patch });

interface Req {
  method: string;
  table: string;
  params: URLSearchParams;
  prefer: string;
  body: unknown;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const tenantLookup = (req: Req): Response | null => (req.table === "tenants" ? json([{ id: TENANT_ID }]) : null);

function scripted(handler: (req: Req) => Response): { db: Db; requests: Req[] } {
  const requests: Req[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const req: Req = {
      method: (init?.method ?? "GET").toUpperCase(),
      table: url.pathname.replace("/rest/v1/", ""),
      params: url.searchParams,
      prefer: new Headers(init?.headers).get("prefer") ?? "",
      body: typeof init?.body === "string" && init.body !== "" ? (JSON.parse(init.body) as unknown) : undefined,
    };
    requests.push(req);
    return handler(req);
  }) as typeof fetch;
  const client = createDbClient({ env: ENV, fetchImpl, logger: () => undefined, sleep: async () => undefined, maxAttempts: 2 });
  return { db: postgresDb({ client, logger: () => undefined }), requests };
}

function harness(handler: (req: Req) => Response) {
  const { db, requests } = scripted(handler);
  return { store: postgresReviewRepliesStore(pgHelpersOf(db)!), requests };
}

describe("replyGrantEndedIn", () => {
  const run = async (handler: (req: Req) => Response) => {
    const { db, requests } = scripted(handler);
    return { ended: await replyGrantEndedIn(pgHelpersOf(db)!, SLUG), requests };
  };

  it("asks for one revoked reply grant of this tenant", async () => {
    const found = await run((req) => tenantLookup(req) ?? json([{ id: "g1" }]));
    expect(found.ended).toBe(true);
    const read = found.requests[1]!;
    expect(read).toMatchObject({ method: "GET", table: "consent_grants" });
    expect(Object.fromEntries(read.params)).toEqual({ select: "id", tenant_id: `eq.${TENANT_ID}`, class: "eq.reviews", method: "eq.portal_toggle", revoked_at: "not.is.null", limit: "1" });
  });

  it("answers no with none, and no for an unknown slug without reading grants", async () => {
    expect((await run((req) => tenantLookup(req) ?? json([]))).ended).toBe(false);
    const unknown = await run(() => json([]));
    expect(unknown.ended).toBe(false);
    expect(unknown.requests.every((r) => r.table === "tenants")).toBe(true);
  });
});

describe("postgresReviewRepliesStore (0001 + 0053)", () => {
  it("insertIfAbsent is one ON CONFLICT (review_id) DO NOTHING insert of 0053's columns, never the reviewer's name or review text", async () => {
    const h = harness((req) => tenantLookup(req) ?? json([{ review_id: "r1" }], 201));
    expect(await h.store.insertIfAbsent(ROW)).toBe(true);
    const insert = h.requests[1]!;
    expect(insert).toMatchObject({ method: "POST", table: REVIEW_REPLIES_TABLE });
    expect(insert.params.get("on_conflict")).toBe("review_id");
    expect(insert.prefer).toContain("resolution=ignore-duplicates");
    expect(insert.body).toEqual({ review_id: "r1", tenant_id: TENANT_ID, ...COLUMNS });
  });

  it("insertIfAbsent answers false when the row already exists", async () => {
    const h = harness((req) => tenantLookup(req) ?? json([]));
    expect(await h.store.insertIfAbsent(ROW)).toBe(false);
  });

  it("get filters on tenant and review, and maps a row with ISO times", async () => {
    const approved = { status: "published", draft_source: "model", owner_edited: true, approved_by: "acct-owner-1", approved_at: "2026-11-12T04:00:00+00:00", approved_text_hash: "a".repeat(64), published_at: "2026-11-12T05:00:00.5+00:00", action_log_id: "log-1" };
    const h = harness((req) => tenantLookup(req) ?? json([raw(approved)]));
    expect(await h.store.get(SLUG, "r1")).toEqual({
      ...ROW,
      status: "published",
      source: "model",
      ownerEdited: true,
      approvedBy: "acct-owner-1",
      approvedAt: "2026-11-12T04:00:00.000Z",
      approvedTextHash: "a".repeat(64),
      publishedAt: "2026-11-12T05:00:00.500Z",
      actionLogId: "log-1",
    });
    const read = h.requests[1]!;
    expect(read.params.get("tenant_id")).toBe(`eq.${TENANT_ID}`);
    expect(read.params.get("review_id")).toBe("eq.r1");
  });

  it("get answers null for no row; get and list answer empty for an unknown slug without reading the table", async () => {
    const none = harness((req) => tenantLookup(req) ?? json([]));
    expect(await none.store.get(SLUG, "r9")).toBeNull();
    const unknown = harness(() => json([]));
    expect(await unknown.store.get("nobody", "r1")).toBeNull();
    expect(await unknown.store.list("nobody")).toEqual([]);
    expect(unknown.requests.every((r) => r.table === "tenants")).toBe(true);
  });

  it("swap is one conditional update of every column, filtered on tenant, review and the expected version", async () => {
    const h = harness((req) => tenantLookup(req) ?? json([{ review_id: "r1" }]));
    expect(await h.store.swap(ROW, { ...ROW, status: "rejected" })).toBe(true);
    const patch = h.requests[1]!;
    expect(patch).toMatchObject({ method: "PATCH", table: REVIEW_REPLIES_TABLE });
    expect(patch.prefer).toContain("return=representation");
    expect(patch.body).toEqual({ ...COLUMNS, status: "rejected" });
    expect(Object.fromEntries(patch.params)).toEqual({
      tenant_id: `eq.${TENANT_ID}`,
      review_id: "eq.r1",
      status: "eq.drafted",
      updated_at: `eq.${AT}`,
      approved_text_hash: "is.null",
      select: "review_id",
    });
  });

  it("swap on an approved version filters on its approved text hash and never puts the reply text in the URL", async () => {
    const h = harness((req) => tenantLookup(req) ?? json([{ review_id: "r1" }]));
    const approved: ReviewReplyRow = { ...ROW, status: "approved", approvedBy: "acct-owner-1", approvedAt: AT, approvedTextHash: "a".repeat(64) };
    await h.store.swap(approved, { ...approved, updatedAt: "2026-11-12T03:00:00.001Z" });
    expect(h.requests[1]!.params.get("approved_text_hash")).toBe(`eq.${"a".repeat(64)}`);
    expect(h.requests[1]!.params.get("status")).toBe("eq.approved");
    expect(h.requests[1]!.params.has("draft")).toBe(false);
  });

  it("swap answers false when no row matched (changed, another tenant's, or purged) and never inserts", async () => {
    const h = harness((req) => tenantLookup(req) ?? json([]));
    expect(await h.store.swap(ROW, ROW)).toBe(false);
    expect(h.requests.filter((r) => r.method === "POST")).toEqual([]);
  });

  it("swap throws when the database refuses the text (0053's draft length check)", async () => {
    const h = harness((req) => tenantLookup(req) ?? json({ code: "23514", message: 'violates check constraint "review_replies_draft_length"' }, 400));
    await expect(h.store.swap(ROW, { ...ROW, text: "" })).rejects.toMatchObject({ name: "DbError" });
  });

  it("writes for an unknown slug fail before the table is touched", async () => {
    const h = harness(() => json([]));
    await expect(h.store.insertIfAbsent(ROW)).rejects.toMatchObject({ name: "DbError", kind: "not_found" });
    await expect(h.store.swap(ROW, ROW)).rejects.toMatchObject({ name: "DbError", kind: "not_found" });
    expect(h.requests.every((r) => r.table === "tenants")).toBe(true);
  });

  it("list reads past one page, in a stable order", async () => {
    const page = (n: number, from: number) => Array.from({ length: n }, (_, i) => raw({ review_id: `r${from + i}` }));
    let reads = 0;
    const h = harness((req) => tenantLookup(req) ?? json(++reads === 1 ? page(1000, 0) : page(2, 1000)));
    expect(await h.store.list(SLUG)).toHaveLength(1002);
    const lists = h.requests.filter((r) => r.table === REVIEW_REPLIES_TABLE);
    expect(lists.map((r) => r.params.get("offset"))).toEqual(["0", "1000"]);
    expect(lists[0]!.params.get("order")).toBe("created_at.asc,review_id.asc");
    expect(lists[0]!.params.get("tenant_id")).toBe(`eq.${TENANT_ID}`);
  });

  it("a status outside the table's four is malformed_response, and a database failure throws", async () => {
    const odd = harness((req) => tenantLookup(req) ?? json([raw({ status: "sent" })]));
    await expect(odd.store.list(SLUG)).rejects.toMatchObject({ name: "DbError", kind: "malformed_response" });
    // What an unapplied 0053 looks like: the column is not there.
    const bare = harness((req) => tenantLookup(req) ?? json({ code: "42703", message: "column does not exist" }, 400));
    await expect(bare.store.list(SLUG)).rejects.toMatchObject({ name: "DbError", kind: "invalid_request" });
  });
});

describe("replyWiring", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    setStoreDbForTests(null);
    installReplyWiringForTests(null);
  });

  /** Whether the wired store keeps a row in the process (memory). */
  const keepsInProcess = async () => {
    await replyWiring().replies.insertIfAbsent(ROW);
    return (await replyWiring().replies.get(SLUG, "r1")) !== null;
  };

  it("files mode keeps one memory store, and sends nothing even with the adapter installed", async () => {
    vi.stubEnv("DATA_BACKEND", "files");
    const { db, requests } = scripted(() => json([]));
    setStoreDbForTests(db);
    expect(replyWiring().replies).toBe(replyWiring().replies);
    expect(await keepsInProcess()).toBe(true);
    expect(requests).toEqual([]);
  });

  it("postgres mode with a Db that is not the adapter keeps the memory store", async () => {
    vi.stubEnv("DATA_BACKEND", "postgres");
    setStoreDbForTests(fakeDb());
    expect(await keepsInProcess()).toBe(true);
  });

  it("a bad DATA_BACKEND keeps the memory store and does not throw", async () => {
    vi.stubEnv("DATA_BACKEND", "sqlite");
    expect(await keepsInProcess()).toBe(true);
  });

  it("postgres mode with the adapter reads review_replies; building the wiring alone sends nothing", async () => {
    vi.stubEnv("DATA_BACKEND", "postgres");
    const { db, requests } = scripted((req) => tenantLookup(req) ?? json([]));
    setStoreDbForTests(db);
    const { replies } = replyWiring();
    expect(requests).toEqual([]);
    await replies.list(SLUG);
    expect(requests.map((r) => r.table)).toEqual(["tenants", REVIEW_REPLIES_TABLE]);
  });

  it("a test's installed store wins in postgres mode; reset clears it", async () => {
    vi.stubEnv("DATA_BACKEND", "postgres");
    setStoreDbForTests(scripted(() => json([])).db);
    const mine = memoryReviewRepliesStore();
    installReplyWiringForTests({ gbpStore: null, replies: mine });
    expect(replyWiring()).toEqual({ gbpStore: null, replies: mine });
    installReplyWiringForTests(null);
    expect(replyWiring().replies).not.toBe(mine);
  });
});

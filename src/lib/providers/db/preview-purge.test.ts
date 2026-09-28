/**
 * `Db.previewPurge` (0019, ADR-0014 condition 2, INV-10) without a database:
 * the postgres adapter against a scripted PostgREST (the real supabase-js
 * client with `fetch` injected), and the fake. Pins the request (a dry run is
 * a GET, so PostgREST runs it read only and the fetch layer may retry it; an
 * execute is one POST with `p_execute: true`, never retried), the argument
 * rules (only an exact `true` deletes; a bad limit sends nothing), the zod
 * parse (a dry run that reports a deletion is malformed, not a result), the
 * fake's dry-run answer, and that the provider's type satisfies the app's
 * `PreviewPurgeTable`. `preview-purge.pg.test.ts` proves 0019 itself.
 */

import { describe, expect, expectTypeOf, it } from "vitest";
import type { PreviewPurgeTable as AppPreviewPurgeTable } from "@/app/_lib/sites/purge";
import { createDbClient } from "./client";
import { DbError } from "./errors";
import { fakeDb } from "./fake";
import type { DbLogRecord } from "./log";
import { postgresDb } from "./postgres";
import { previewPurgeRowsFrom } from "./preview-purge";
import type { PreviewPurgeTable } from "./types";

const BASE = "https://abcdefghijklmnopqrst.supabase.co";
const ENV = { SUPABASE_URL: BASE, SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test_only_0123456789" };
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

interface Req {
  method: string;
  path: string;
  params: URLSearchParams;
  body: unknown;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function harness(handler: (req: Req) => Response) {
  const requests: Req[] = [];
  const logs: DbLogRecord[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const req: Req = {
      method: (init?.method ?? "GET").toUpperCase(),
      path: url.pathname.replace("/rest/v1/", ""),
      params: url.searchParams,
      body: typeof init?.body === "string" && init.body !== "" ? (JSON.parse(init.body) as unknown) : undefined,
    };
    requests.push(req);
    return handler(req);
  }) as typeof fetch;
  const client = createDbClient({ env: ENV, fetchImpl, logger: (r) => logs.push(r), sleep: async () => undefined, maxAttempts: 3 });
  return { db: postgresDb({ client, logger: (r) => logs.push(r) }), requests, logs };
}

const row = (id: string, slug: string, outcome: string, reasons: string[] = []) => ({
  candidate_id: id,
  candidate_slug: slug,
  candidate_purge_after: "2026-06-01T00:00:00+00:00",
  outcome,
  reasons,
});

const kindOf = async (p: Promise<unknown>) =>
  p.then(
    () => "resolved",
    (e: unknown) => (e instanceof DbError ? e.kind : "other"),
  );

describe("the contract", () => {
  it("the provider's PreviewPurgeTable satisfies the app's PreviewPurgeTable", () => {
    expectTypeOf<PreviewPurgeTable>().toMatchTypeOf<AppPreviewPurgeTable>();
  });
});

describe("postgres: the request", () => {
  it("a dry run by default: one GET to /rpc/purge_unclaimed_previews with p_execute=false and p_limit=25; rows mapped camelCase", async () => {
    const h = harness(() => json([row(A, "old-prospect", "would_purge"), row(B, "claimed-one", "skipped", ["claim", "subscription:claimed"])]));
    const rows = await h.db.previewPurge.run();
    expect(h.requests).toHaveLength(1);
    expect(h.requests[0]!.method).toBe("GET");
    expect(h.requests[0]!.path).toBe("rpc/purge_unclaimed_previews");
    expect(Object.fromEntries(h.requests[0]!.params)).toEqual({ p_execute: "false", p_limit: "25" });
    expect(rows).toEqual([
      { tenantId: A, slug: "old-prospect", purgeAfter: "2026-06-01T00:00:00.000Z", outcome: "would_purge", reasons: [] },
      { tenantId: B, slug: "claimed-one", purgeAfter: "2026-06-01T00:00:00.000Z", outcome: "skipped", reasons: ["claim", "subscription:claimed"] },
    ]);
  });

  it("only an exact true executes: anything else is a GET dry run", async () => {
    for (const execute of [false, undefined, "true", 1, "yes", {}] as unknown[]) {
      const h = harness(() => json([]));
      await h.db.previewPurge.run({ execute: execute as boolean, limit: 10 });
      expect(h.requests[0]!.method, String(execute)).toBe("GET");
      expect(h.requests[0]!.params.get("p_execute"), String(execute)).toBe("false");
    }
  });

  it("execute: one POST with p_execute true and the limit in the body", async () => {
    const h = harness(() => json([row(A, "old-prospect", "purged")]));
    const rows = await h.db.previewPurge.run({ execute: true, limit: 500 });
    expect(h.requests).toHaveLength(1);
    expect(h.requests[0]!.method).toBe("POST");
    expect(h.requests[0]!.body).toEqual({ p_execute: true, p_limit: 500 });
    expect(rows[0]!.outcome).toBe("purged");
  });

  it("execute is never retried: a 503 is one request and an upstream error", async () => {
    const h = harness(() => json({ message: "down" }, 503));
    expect(await kindOf(h.db.previewPurge.run({ execute: true, limit: 5 }))).toBe("upstream");
    expect(h.requests).toHaveLength(1);
  });

  it("a dry run is a read and is retried with the fetch layer's policy", async () => {
    let calls = 0;
    const h = harness(() => (++calls < 3 ? json({ message: "down" }, 503) : json([])));
    expect(await h.db.previewPurge.run()).toEqual([]);
    expect(h.requests.map((r) => r.method)).toEqual(["GET", "GET", "GET"]);
  });

  it("a limit outside 1 to 500, or not an integer, sends nothing", async () => {
    for (const limit of [0, -1, 501, 2.5, Number.NaN, "25"] as unknown[]) {
      const h = harness(() => json([]));
      expect(await kindOf(h.db.previewPurge.run({ limit: limit as number })), String(limit)).toBe("invalid_request");
      expect(h.requests, String(limit)).toEqual([]);
    }
  });

  it("the trigger's P0001 on a direct raise surfaces as refused, never as rows", async () => {
    const h = harness(() => json({ code: "P0001", message: "tenant_purge_guard: tenant x is protected" }, 400));
    expect(await kindOf(h.db.previewPurge.run({ execute: true, limit: 1 }))).toBe("refused");
  });

  it("a failed row inside an execute is returned as failed with its sqlstate, never as purged", async () => {
    const h = harness(() => json([row(A, "raced", "failed", ["sqlstate:P0001"])]));
    expect(await h.db.previewPurge.run({ execute: true, limit: 1 })).toEqual([
      { tenantId: A, slug: "raced", purgeAfter: "2026-06-01T00:00:00.000Z", outcome: "failed", reasons: ["sqlstate:P0001"] },
    ]);
  });
});

describe("postgres: the parse refuses what 0019 never answers", () => {
  const cases: Array<[string, boolean, unknown]> = [
    ["a dry run reporting purged", false, [row(A, "x", "purged")]],
    ["a dry run reporting failed", false, [row(A, "x", "failed", ["sqlstate:P0001"])]],
    ["a skipped row with no reason", true, [row(A, "x", "skipped")]],
    ["a would_purge row with a reason", false, [row(A, "x", "would_purge", ["claim"])]],
    ["a purged row with a reason", true, [row(A, "x", "purged", ["claim"])]],
    ["a failed row without a sqlstate", true, [row(A, "x", "failed", ["oops"])]],
    ["an unknown outcome", true, [row(A, "x", "deleted")]],
    ["an extra column", true, [{ ...row(A, "x", "would_purge"), owner_email: "owner@private.example" }]],
    ["a non-uuid id", true, [row("x", "x", "would_purge")]],
    ["a purge time that is not a time", true, [{ ...row(A, "x", "would_purge"), candidate_purge_after: "soon" }]],
    ["a tenant listed twice", true, [row(A, "x", "would_purge"), row(A, "x", "would_purge")]],
    ["more rows than the limit", true, [row(A, "x", "would_purge"), row(B, "y", "would_purge")]],
    ["not an array", true, { rows: [] }],
  ];
  for (const [label, execute, data] of cases) {
    it(label, () => {
      const limit = label === "more rows than the limit" ? 1 : 25;
      let caught: unknown;
      try {
        previewPurgeRowsFrom("previewPurge.run", execute, limit, data);
      } catch (e) {
        caught = e;
      }
      expect(caught instanceof DbError && caught.kind, label).toBe("malformed_response");
      expect(String((caught as Error).message)).not.toContain("owner@private.example");
    });
  }
});

describe("the fake: a dry-run shape, always", () => {
  const NOW = new Date("2026-09-28T12:00:00.000Z");
  const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

  async function seeded() {
    // The fake stamps created_at from its clock, so the clock is set back for each insert.
    let clock = NOW;
    const db = fakeDb({ now: () => clock });
    const org = (await db.organizations.getIdByName("The North"))!;
    const add = async (slug: string, createdDaysAgo: number, purgeDaysAgo: number, ownerEmail?: string) => {
      clock = new Date(daysAgo(createdDaysAgo));
      await db.tenants.insert({ orgId: org, slug, purgeAfter: daysAgo(purgeDaysAgo) });
      clock = NOW;
      if (ownerEmail) await db.tenants.updateLifecycle(slug, { ownerEmail });
    };
    await add("old-prospect", 120, 30);
    await add("older-prospect", 150, 60);
    await add("too-young", 60, 5);
    await add("not-expired", 120, -5);
    await add("owned", 120, 10, "owner@private.example");
    await add("claimed-none", 120, 20);
    await db.subscriptions.upsert("claimed-none", {
      state: "none",
      ownerEmail: null,
      accountId: null,
      claimedAt: daysAgo(3),
      tier: null,
      startedAt: null,
      billingAnchorDay: null,
      currentPeriodEnd: null,
      canceledAt: null,
      publishedAt: null,
      activeSessionId: null,
      live: null,
    });
    await add("active-sub", 120, 20);
    await db.subscriptions.upsert("active-sub", {
      state: "active",
      ownerEmail: null,
      accountId: null,
      claimedAt: null,
      tier: "growth",
      startedAt: daysAgo(10),
      billingAnchorDay: 1,
      currentPeriodEnd: null,
      canceledAt: null,
      publishedAt: null,
      activeSessionId: null,
      live: null,
    });
    return db;
  }

  it("0019's predicate, order and blocker labels; nothing written, and execute answers the same", async () => {
    const db = await seeded();
    const before = db.counts();
    const dry = await db.previewPurge.run();
    expect(dry.map((r) => [r.slug, r.outcome, r.reasons])).toEqual([
      ["older-prospect", "would_purge", []],
      ["old-prospect", "would_purge", []],
      ["claimed-none", "skipped", ["claim"]],
      ["owned", "skipped", ["owner"]],
    ]);
    expect(await db.previewPurge.run({ execute: true, limit: 25 })).toEqual(dry);
    expect(db.counts()).toEqual(before);
    expect(await db.tenants.getBySlug("old-prospect")).not.toBeNull();
  });

  it("the limit takes the earliest purge dates, and a bad limit is invalid_request", async () => {
    const db = await seeded();
    expect((await db.previewPurge.run({ limit: 1 })).map((r) => r.slug)).toEqual(["older-prospect"]);
    expect(await kindOf(db.previewPurge.run({ limit: 0 }))).toBe("invalid_request");
    expect(await kindOf(db.previewPurge.run({ limit: 501 }))).toBe("invalid_request");
  });
});

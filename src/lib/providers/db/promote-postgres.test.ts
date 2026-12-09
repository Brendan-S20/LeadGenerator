/**
 * `postgresDb().sites` promote against a scripted PostgREST: the real
 * supabase-js client with `fetch` injected, so nothing leaves the process.
 * Pins what the scratch run cannot see: the exact RPC request 0013's contract
 * names, that it is sent once and never retried by the fetch layer, the
 * SQLSTATE mapping, the deadlock retry, the reconciliation after an answer
 * that never arrived, and that no page HTML, slug or row value reaches an
 * error or a log line. `promote.pg.test.ts` proves 0013 answers these
 * requests the way the contract says.
 */

import { describe, expect, it } from "vitest";
import { createDbClient } from "./client";
import { DbError } from "./errors";
import type { DbLogRecord } from "./log";
import { postgresDb } from "./postgres";
import type { GenerationOutput } from "./types";

const BASE = "https://abcdefghijklmnopqrst.supabase.co";
const ENV = { SUPABASE_URL: BASE, SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test_only_0123456789" };
const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OLD_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const NEW_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const SECRET_HTML = "<html>owner@private-home.example 12 Owner Street</html>";

interface Req {
  method: string;
  path: string;
  params: URLSearchParams;
  headers: Headers;
  body: unknown;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function harness(handler: (req: Req) => Response | Promise<Response>, options: { maxAttempts?: number } = {}) {
  const requests: Req[] = [];
  const logs: DbLogRecord[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const req: Req = {
      method: (init?.method ?? "GET").toUpperCase(),
      path: url.pathname.replace("/rest/v1/", ""),
      params: url.searchParams,
      headers: new Headers(init?.headers),
      body: typeof init?.body === "string" && init.body !== "" ? (JSON.parse(init.body) as unknown) : undefined,
    };
    requests.push(req);
    return handler(req);
  }) as typeof fetch;
  const client = createDbClient({ env: ENV, fetchImpl, logger: (r) => logs.push(r), sleep: async () => undefined, maxAttempts: options.maxAttempts ?? 3 });
  return { db: postgresDb({ client, logger: (r) => logs.push(r) }), requests, logs };
}

const output: GenerationOutput = {
  planJson: { schema: 1, b: { y: 2, x: 1 } },
  theme: { id: "harbor" },
  channel: "fixture-replay",
  costUsd: 0,
  ms: 12.6,
  startedAt: "2026-09-25T12:00:00.000Z",
  finishedAt: "2026-09-25T12:00:00.012Z",
  qaReport: { passed: true },
  pages: [
    { path: "/", title: "Home", sections: { path: "/" }, renderedHtml: SECRET_HTML },
    { path: "/about", title: "About", meta: { d: 1 }, sections: [], renderedHtml: "<html>about</html>" },
  ],
};

const siteRow = (id: string, version: number, status: string) => ({
  id,
  tenant_id: TENANT_ID,
  version,
  status,
  channel: "fixture-replay",
  gen_cost_usd: 0,
  gen_ms: 13,
  started_at: "2026-09-25T12:00:00+00:00",
  finished_at: "2026-09-25T12:00:00.012+00:00",
  qa_report: { passed: true },
  last_error: null,
  created_at: "2026-09-25T12:00:01+00:00",
});

/** Answers the reads every promote makes, and hands the RPC to `rpc`. */
function world(rpc: (req: Req, n: number) => Response, served: () => unknown = () => [siteRow(OLD_ID, 1, "ready")]) {
  let calls = 0;
  return (req: Req): Response => {
    if (req.path === "tenants") return json({ id: TENANT_ID });
    if (req.path === "rpc/promote_site") return rpc(req, (calls += 1));
    if (req.path === "sites" && req.params.get("id") === `eq.${NEW_ID}`) return json(siteRow(NEW_ID, 2, "ready"));
    if (req.path === "sites") return json(served());
    return json(null, 404);
  };
}

const error = (code: string, status = 400) => json({ code, message: `promote_site: ${SECRET_HTML}`, details: SECRET_HTML, hint: null }, status);

describe("sites.promote: the request", () => {
  it("is one POST to /rpc/promote_site carrying exactly 0013's four arguments and their keys", async () => {
    const { db, requests } = harness(world(() => json(NEW_ID)));
    const result = await db.sites.promote("alpha-roofing", { replaces: OLD_ID, output });
    expect(result).toEqual({ outcome: "promoted", site: expect.objectContaining({ id: NEW_ID, version: 2, status: "ready", slug: "alpha-roofing" }) });

    const rpcs = requests.filter((r) => r.path === "rpc/promote_site");
    expect(rpcs).toHaveLength(1);
    const [rpc] = rpcs;
    expect(rpc!.method).toBe("POST");
    expect(rpc!.headers.get("prefer") ?? "").not.toMatch(/resolution=/);
    const body = rpc!.body as { p_slug: string; p_replaces: string; p_site: Record<string, unknown>; p_pages: Record<string, unknown>[] };
    expect(Object.keys(body).sort()).toEqual(["p_pages", "p_replaces", "p_site", "p_slug"]);
    expect(body.p_slug).toBe("alpha-roofing");
    expect(body.p_replaces).toBe(OLD_ID);
    expect(body.p_site).toEqual({
      plan_json: output.planJson,
      theme: output.theme,
      channel: "fixture-replay",
      gen_cost_usd: 0,
      gen_ms: 13,
      started_at: output.startedAt,
      finished_at: output.finishedAt,
      qa_report: output.qaReport,
    });
    expect(body.p_pages).toEqual([
      { path: "/", title: "Home", meta: {}, sections: { path: "/" }, rendered_html: SECRET_HTML },
      { path: "/about", title: "About", meta: { d: 1 }, sections: [], rendered_html: "<html>about</html>" },
    ]);
    // Nothing is written by any other request: the swap is the function's.
    expect(requests.filter((r) => r.method !== "GET" && r.path !== "rpc/promote_site")).toEqual([]);
  });

  it("carries the generation's own channel (api, handoff) and its real cost and ms into p_site (ADR-0023 decision 3)", async () => {
    for (const [channel, costUsd, ms, genMs] of [
      ["api", 0.4712, 91234.6, 91235],
      ["handoff", 0, 0, 0],
    ] as const) {
      const { db, requests } = harness(world(() => json(NEW_ID)));
      await db.sites.promote("alpha-roofing", { replaces: OLD_ID, output: { ...output, channel, costUsd, ms } });
      const body = requests.find((r) => r.path === "rpc/promote_site")!.body as { p_site: Record<string, unknown> };
      expect(body.p_site, channel).toMatchObject({ channel, gen_cost_usd: costUsd, gen_ms: genMs });
    }
  });

  it("theme is omitted when the output has none, as generationColumns does", async () => {
    const { db, requests } = harness(world(() => json(NEW_ID)));
    const { theme: _theme, ...noTheme } = output;
    await db.sites.promote("alpha-roofing", { replaces: OLD_ID, output: noTheme });
    const body = requests.find((r) => r.path === "rpc/promote_site")!.body as { p_site: Record<string, unknown> };
    expect(Object.keys(body.p_site)).not.toContain("theme");
  });

  it("a 503 is not retried by the fetch layer: a repeat after a landed swap would read as stale", async () => {
    const { db, requests } = harness(world(() => error("XX000", 503), () => [siteRow(OLD_ID, 1, "ready")]));
    await expect(db.sites.promote("alpha-roofing", { replaces: OLD_ID, output })).rejects.toMatchObject({ kind: "upstream" });
    expect(requests.filter((r) => r.path === "rpc/promote_site")).toHaveLength(1);
  });

  it("a replaces that is not a uuid is stale without any RPC", async () => {
    const { db, requests } = harness(world(() => json(NEW_ID)));
    const result = await db.sites.promote("alpha-roofing", { replaces: "v1", output });
    expect(result).toEqual({ outcome: "stale", served: expect.objectContaining({ id: OLD_ID }) });
    expect(requests.filter((r) => r.path === "rpc/promote_site")).toEqual([]);
  });

  it("duplicate page paths are invalid_request before any RPC", async () => {
    const { db, requests } = harness(world(() => json(NEW_ID)));
    const twice = { ...output, pages: [output.pages[0]!, output.pages[0]!] };
    await expect(db.sites.promote("alpha-roofing", { replaces: OLD_ID, output: twice })).rejects.toMatchObject({ kind: "invalid_request", code: "22023" });
    expect(requests.filter((r) => r.path === "rpc/promote_site")).toEqual([]);
  });
});

describe("sites.promote: the SQLSTATEs", () => {
  it("NL409 and 23505 are stale, re-reading what is served now", async () => {
    for (const code of ["NL409", "23505"]) {
      const { db } = harness(world(() => error(code, code === "23505" ? 409 : 400), () => [siteRow(NEW_ID, 2, "ready")]));
      expect(await db.sites.promote("alpha-roofing", { replaces: OLD_ID, output })).toEqual({ outcome: "stale", served: expect.objectContaining({ id: NEW_ID }) });
    }
    const { db } = harness(world(() => error("NL409"), () => []));
    expect(await db.sites.promote("alpha-roofing", { replaces: OLD_ID, output })).toEqual({ outcome: "stale", served: null });
  });

  it("NL404 is not_found; 22023 is invalid_request; neither echoes the page HTML or the message", async () => {
    for (const [code, kind] of [
      ["NL404", "not_found"],
      ["22023", "invalid_request"],
    ] as const) {
      const { db, logs } = harness(world(() => error(code)));
      const err = await db.sites.promote("alpha-roofing", { replaces: OLD_ID, output }).then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(DbError);
      expect((err as DbError).kind).toBe(kind);
      expect((err as DbError).code).toBe(code);
      const text = `${(err as Error).message} ${JSON.stringify(logs)}`;
      expect(text).not.toContain("Owner Street");
      expect(text).not.toContain("private-home");
    }
  });

  it("a deadlock (40P01) rolled the call back whole, so it is retried, at most three calls", async () => {
    const once = harness(world((_req, n) => (n === 1 ? error("40P01", 409) : json(NEW_ID))));
    expect((await once.db.sites.promote("alpha-roofing", { replaces: OLD_ID, output })).outcome).toBe("promoted");
    expect(once.requests.filter((r) => r.path === "rpc/promote_site")).toHaveLength(2);

    const always = harness(world(() => error("40P01", 409)));
    await expect(always.db.sites.promote("alpha-roofing", { replaces: OLD_ID, output })).rejects.toMatchObject({ code: "40P01" });
    expect(always.requests.filter((r) => r.path === "rpc/promote_site")).toHaveLength(3);
  });
});

describe("sites.promote: an answer that never arrived", () => {
  const servedNew = () => ({
    ...siteRow(NEW_ID, 2, "ready"),
    plan_json: { b: { x: 1, y: 2 }, schema: 1 },
    tenants: { slug: "alpha-roofing" },
    site_pages: [
      { path: "/about", title: "About", meta: { d: 1 }, sections: [], rendered_html: "<html>about</html>" },
      { path: "/", title: "Home", meta: {}, sections: { path: "/" }, rendered_html: SECRET_HTML },
    ],
  });

  function afterLostAnswer(served: () => unknown, oldStatus = "superseded") {
    return (req: Req): Response => {
      if (req.path === "tenants") return json({ id: TENANT_ID });
      if (req.path === "rpc/promote_site") return error("XX000", 504);
      if (req.path === "sites" && req.params.get("id") === `eq.${OLD_ID}`) return json(siteRow(OLD_ID, 1, oldStatus));
      if (req.path === "sites") return json(served());
      return json(null, 404);
    };
  }

  it("is promoted when the replaced row is superseded and what is served carries exactly this output", async () => {
    const { db, requests } = harness(afterLostAnswer(servedNew));
    const result = await db.sites.promote("alpha-roofing", { replaces: OLD_ID, output });
    expect(result).toEqual({ outcome: "promoted", site: expect.objectContaining({ id: NEW_ID, version: 2 }) });
    expect(requests.filter((r) => r.path === "rpc/promote_site")).toHaveLength(1);
  });

  it("rethrows when the swap cannot be proven: the old row still ready, or someone else's site served", async () => {
    const stillReady = harness(afterLostAnswer(servedNew, "ready"));
    await expect(stillReady.db.sites.promote("alpha-roofing", { replaces: OLD_ID, output })).rejects.toMatchObject({ kind: "upstream" });

    const other = harness(afterLostAnswer(() => ({ ...servedNew(), plan_json: { schema: 1, other: true } })));
    await expect(other.db.sites.promote("alpha-roofing", { replaces: OLD_ID, output })).rejects.toMatchObject({ kind: "upstream" });

    const otherPage = harness(afterLostAnswer(() => ({ ...servedNew(), site_pages: [servedNew().site_pages[0]] })));
    await expect(otherPage.db.sites.promote("alpha-roofing", { replaces: OLD_ID, output })).rejects.toMatchObject({ kind: "upstream" });
  });
});

describe("sites.getServed and recordPromoteFailure", () => {
  it("getServed reads the lowest ready row with plan_json and its pages, filtered on the slug", async () => {
    const { db, requests } = harness(() => json({ ...siteRow(OLD_ID, 1, "ready"), plan_json: { schema: 1 }, tenants: { slug: "alpha-roofing" }, site_pages: [] }));
    const row = await db.sites.getServed("alpha-roofing");
    expect(row).toMatchObject({ id: OLD_ID, planJson: { schema: 1 }, pages: [] });
    const [read] = requests;
    expect(read!.params.get("tenants.slug")).toBe("eq.alpha-roofing");
    expect(read!.params.get("status")).toBe("eq.ready");
    expect(read!.params.get("order")).toBe("version.asc");
    expect(read!.params.get("select")).toContain("plan_json");
  });

  it("recordPromoteFailure is one insert of a row born superseded, channel promote_failed, never qa_failed and never generating", async () => {
    const { db, requests } = harness((req) => {
      if (req.path === "tenants") return json({ id: TENANT_ID });
      if (req.method === "GET") return json({ version: 2 });
      return json(null, 201);
    });
    await db.sites.recordPromoteFailure("alpha-roofing", { error: "promote: gate", at: "2026-09-25T13:00:00.000Z", qaReport: { findings: [] } });
    const posts = requests.filter((r) => r.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0]!.path).toBe("sites");
    expect(posts[0]!.headers.get("prefer")).toContain("resolution=ignore-duplicates");
    expect(posts[0]!.body).toMatchObject({
      tenant_id: TENANT_ID,
      version: 3,
      status: "superseded",
      channel: "promote_failed",
      last_error: "promote: gate",
      finished_at: "2026-09-25T13:00:00.000Z",
      started_at: "2026-09-25T13:00:00.000Z",
      qa_report: { findings: [] },
      plan_json: {},
    });
    expect(requests.filter((r) => r.method === "PATCH")).toEqual([]);
  });
});

describe("sites.recordRegenerateDiscard (ADR-0023 decision 4)", () => {
  const DISCARD_ID_ROW = (id: string) => ({
    ...siteRow(id, 3, "superseded"),
    channel: "regenerate_discarded",
    gen_cost_usd: 0.4512,
    gen_ms: 88123,
    last_error: "stale: a photo promote swapped first",
  });

  it("is one insert of a row born superseded, channel regenerate_discarded, the reason in last_error and the spend in gen_cost_usd and gen_ms; nothing served is touched", async () => {
    let inserted: string | null = null;
    const { db, requests } = harness((req) => {
      if (req.path === "tenants") return json({ id: TENANT_ID });
      if (req.method === "POST" && req.path === "sites") {
        inserted = (req.body as { id: string }).id;
        return json(null, 201);
      }
      if (req.method === "GET" && req.params.get("id")) return json(DISCARD_ID_ROW(inserted!));
      if (req.method === "GET") return json({ version: 2 });
      return json(null, 404);
    });
    const row = await db.sites.recordRegenerateDiscard("alpha-roofing", {
      reason: "stale",
      detail: "a photo promote swapped first",
      costUsd: 0.4512,
      ms: 88123.4,
      startedAt: "2026-09-27T10:00:00.000Z",
      finishedAt: "2026-09-27T10:01:28.123Z",
    });
    expect(row).toMatchObject({ id: inserted, status: "superseded", channel: "regenerate_discarded", costUsd: 0.4512, ms: 88123, slug: "alpha-roofing" });

    const posts = requests.filter((r) => r.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0]!.path).toBe("sites");
    expect(posts[0]!.headers.get("prefer")).toContain("resolution=ignore-duplicates");
    expect(posts[0]!.body).toEqual({
      id: inserted,
      tenant_id: TENANT_ID,
      version: 3,
      status: "superseded",
      plan_json: {},
      channel: "regenerate_discarded",
      gen_cost_usd: 0.4512,
      gen_ms: 88123,
      started_at: "2026-09-27T10:00:00.000Z",
      finished_at: "2026-09-27T10:01:28.123Z",
      qa_report: null,
      last_error: "stale: a photo promote swapped first",
    });
    // No PATCH (nothing superseded), no RPC (no swap), no page write.
    expect(requests.filter((r) => r.method === "PATCH" || r.path.startsWith("rpc/") || r.path === "site_pages")).toEqual([]);
  });

  it("a discard it cannot record is refused as invalid_request 22023 before any write", async () => {
    const { db, requests } = harness((req) => (req.path === "tenants" ? json({ id: TENANT_ID }) : json({ version: 1 })));
    await expect(
      db.sites.recordRegenerateDiscard("alpha-roofing", { reason: "unchanged", costUsd: -1, ms: 0, startedAt: "2026-09-27T10:00:00.000Z", finishedAt: "2026-09-27T10:00:00.000Z" }),
    ).rejects.toMatchObject({ kind: "invalid_request", code: "22023" });
    expect(requests.filter((r) => r.method !== "GET")).toEqual([]);
  });
});

describe("sites.stampBuiltFacts (issue #520 follow-up)", () => {
  const SHA = "a".repeat(64);
  const facts = { displayName: "Alpha Roofing" };
  const route = (plan: unknown, patched: unknown[] = [{ id: OLD_ID }]) => (req: Req) => {
    if (req.path === "tenants") return json({ id: TENANT_ID });
    if (req.path === "sites" && req.method === "GET") return json(plan === null ? null : { plan_json: plan });
    if (req.path === "sites" && req.method === "PATCH") return json(patched);
    return json({ message: "unexpected" }, 500);
  };

  it("reads the ready row by id and tenant, then patches only plan_json, guarded on ready, the digest and no builtFacts yet", async () => {
    const { db, requests } = harness(route({ schema: 1, factsSha256: SHA }));
    expect(await db.sites.stampBuiltFacts("alpha", { siteId: OLD_ID, factsSha256: SHA, builtFacts: facts })).toBe(true);
    const read = requests.find((r) => r.path === "sites" && r.method === "GET")!;
    expect(read.params.get("id")).toBe(`eq.${OLD_ID}`);
    expect(read.params.get("tenant_id")).toBe(`eq.${TENANT_ID}`);
    expect(read.params.get("status")).toBe("eq.ready");
    const patch = requests.filter((r) => r.method === "PATCH");
    expect(patch).toHaveLength(1);
    expect(patch[0]!.body).toEqual({ plan_json: { schema: 1, factsSha256: SHA, builtFacts: facts } });
    expect(patch[0]!.params.get("id")).toBe(`eq.${OLD_ID}`);
    expect(patch[0]!.params.get("tenant_id")).toBe(`eq.${TENANT_ID}`);
    expect(patch[0]!.params.get("status")).toBe("eq.ready");
    expect(patch[0]!.params.get("plan_json->>factsSha256")).toBe(`eq.${SHA}`);
    expect(patch[0]!.params.get("plan_json->builtFacts")).toBe("is.null");
  });

  it("writes nothing when the row moved on, carries another digest, or already has builtFacts", async () => {
    for (const plan of [null, { factsSha256: "b".repeat(64) }, { factsSha256: SHA, builtFacts: facts }]) {
      const { db, requests } = harness(route(plan));
      expect(await db.sites.stampBuiltFacts("alpha", { siteId: OLD_ID, factsSha256: SHA, builtFacts: facts })).toBe(false);
      expect(requests.filter((r) => r.method === "PATCH")).toHaveLength(0);
    }
  });

  it("is false when the guarded patch matched no row (a promote landed in between)", async () => {
    const { db } = harness(route({ factsSha256: SHA }, []));
    expect(await db.sites.stampBuiltFacts("alpha", { siteId: OLD_ID, factsSha256: SHA, builtFacts: facts })).toBe(false);
  });
});

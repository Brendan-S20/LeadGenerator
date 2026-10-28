/**
 * `Db.fixturePurge` (0038, #96) without a database: the postgres adapter
 * against a scripted PostgREST, the fake, the zod parse, and that the lists
 * here are the lists in the migration. `fixture-purge.pg.test.ts` proves 0038
 * itself.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createDbClient } from "./client";
import { DbError } from "./errors";
import { confirmation } from "./fact-confirm-contract";
import { fakeDb, FAKE_NORTH_ORG_ID } from "./fake";
import {
  FIXTURE_PURGE_ALLOWLIST,
  FIXTURE_PURGE_KEEP,
  SETTLE_EXCEPTION,
  fixturePurgeRowsFrom,
  fixtureSlugRefusal,
} from "./fixture-purge";
import { postgresDb } from "./postgres";

const BASE = "https://abcdefghijklmnopqrst.supabase.co";
const ENV = { SUPABASE_URL: BASE, SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test_only_0123456789" };
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

interface Req {
  method: string;
  path: string;
  params: URLSearchParams;
  body: unknown;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function harness(handler: (req: Req) => Response) {
  const requests: Req[] = [];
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
  const client = createDbClient({ env: ENV, fetchImpl, logger: () => undefined, sleep: async () => undefined, maxAttempts: 3 });
  return { db: postgresDb({ client, logger: () => undefined }), requests };
}

const row = (slug: string, outcome: string, reasons: string[] = [], tenantId: string | null = A) => ({ slug, tenant_id: tenantId, outcome, reasons });

const kindOf = async (p: Promise<unknown>) =>
  p.then(
    () => "resolved",
    (e: unknown) => (e instanceof DbError ? e.kind : "other"),
  );

describe("the lists agree with 0038", () => {
  const sql = readFileSync(join(process.cwd(), "supabase/migrations/0038_fixture_purge_allowlist.sql"), "utf8");
  const listIn = (name: string) => {
    const m = new RegExp(`${name} constant text\\[\\] := array\\[([^\\]]*)\\]`).exec(sql);
    return [...(m?.[1] ?? "").matchAll(/'([^']+)'/g)].map((x) => x[1]);
  };

  it("allowlist, keep list and the settle exception are the migration's constants", () => {
    expect(listIn("c_allow")).toEqual([...FIXTURE_PURGE_ALLOWLIST]);
    expect(listIn("c_keep")).toEqual([...FIXTURE_PURGE_KEEP]);
    expect(sql).toContain(`c_settle constant text := '${SETTLE_EXCEPTION.slug}'`);
    expect(sql).toContain(`c_settle_attestations constant int := ${SETTLE_EXCEPTION.attestations}`);
    expect(sql).toContain(`c_settle_note constant text := '${SETTLE_EXCEPTION.note}'`);
  });

  it("is exactly Brendan's nine, and never a kept tenant", () => {
    expect(FIXTURE_PURGE_ALLOWLIST).toHaveLength(9);
    expect(SETTLE_EXCEPTION.note).toBe("fixture cleanup for #96 settle-roofing exception");
    for (const k of FIXTURE_PURGE_KEEP) {
      expect(FIXTURE_PURGE_ALLOWLIST).not.toContain(k);
      expect(fixtureSlugRefusal(k)).toBe("keep");
    }
    expect(fixtureSlugRefusal("someone-real")).toBe("not_allowlisted");
    expect(fixtureSlugRefusal("settle-roofing")).toBeNull();
  });
});

describe("postgres: the request", () => {
  it("a dry run by default: one GET with p_execute=false and no p_slugs (the whole allowlist)", async () => {
    const h = harness(() => json([row("alpha-roofing", "would_purge"), row("pb-held-law", "absent", ["already_purged"], null)]));
    const rows = await h.db.fixturePurge.run();
    expect(h.requests).toHaveLength(1);
    expect(h.requests[0]!.method).toBe("GET");
    expect(h.requests[0]!.path).toBe("rpc/purge_allowlisted_fixtures");
    expect(Object.fromEntries(h.requests[0]!.params)).toEqual({ p_execute: "false" });
    expect(rows).toEqual([
      { slug: "alpha-roofing", tenantId: A, outcome: "would_purge", reasons: [] },
      { slug: "pb-held-law", tenantId: null, outcome: "absent", reasons: ["already_purged"] },
    ]);
  });

  it("only an exact true executes; execute is one POST with the slugs in the body, never retried", async () => {
    for (const execute of [false, undefined, "true", 1] as unknown[]) {
      const h = harness(() => json([]));
      await h.db.fixturePurge.run({ execute: execute as boolean });
      expect(h.requests[0]!.method, String(execute)).toBe("GET");
    }
    const h = harness(() => json([row("settle-roofing", "purged", ["exception:fact_attestations:26"])]));
    await h.db.fixturePurge.run({ execute: true, slugs: ["settle-roofing", "settle-roofing"] });
    expect(h.requests[0]!.method).toBe("POST");
    expect(h.requests[0]!.body).toEqual({ p_execute: true, p_slugs: ["settle-roofing"] });

    const down = harness(() => json({ message: "down" }, 503));
    expect(await kindOf(down.db.fixturePurge.run({ execute: true }))).toBe("upstream");
    expect(down.requests).toHaveLength(1);
  });

  it("malformed slugs send nothing", async () => {
    for (const slugs of [[], ["Bad Slug"], ["x'; drop"], Array.from({ length: 21 }, (_, i) => `s${i}`), "settle-roofing"] as unknown[]) {
      const h = harness(() => json([]));
      expect(await kindOf(h.db.fixturePurge.run({ slugs: slugs as string[] })), JSON.stringify(slugs)).toBe("invalid_request");
      expect(h.requests).toEqual([]);
    }
  });

  it("the database's refusal of a kept slug surfaces as an error, never as rows", async () => {
    const h = harness(() => json({ code: "P0001", message: "purge_allowlisted_fixtures: 1 slug(s) are kept" }, 400));
    expect(await kindOf(h.db.fixturePurge.run({ execute: true, slugs: ["vandenberg-roofing"] }))).toBe("refused");
  });
});

describe("the parse", () => {
  const bad = (execute: boolean, data: unknown) => {
    try {
      fixturePurgeRowsFrom("op", execute, data);
      return "parsed";
    } catch (e) {
      return e instanceof DbError ? e.kind : "other";
    }
  };

  it("refuses an answer that would hide a deletion it should not have made", () => {
    expect(bad(false, [row("alpha-roofing", "purged")])).toBe("malformed_response");
    expect(bad(true, [row("vandenberg-roofing", "purged")])).toBe("malformed_response");
    expect(bad(true, [row("someone-real", "purged")])).toBe("malformed_response");
    expect(bad(false, [row("alpha-roofing", "refused", ["keep"], null)])).toBe("malformed_response");
    expect(bad(true, [row("alpha-roofing", "purged", ["exception:fact_attestations:26"])])).toBe("malformed_response");
    expect(bad(true, [row("settle-roofing", "purged", ["exception:fact_attestations:27"])])).toBe("malformed_response");
    expect(bad(false, [row("alpha-roofing", "skipped")])).toBe("malformed_response");
    expect(bad(true, [row("alpha-roofing", "failed", ["boom"])])).toBe("malformed_response");
    expect(bad(false, [row("alpha-roofing", "would_purge"), row("alpha-roofing", "would_purge")])).toBe("malformed_response");
  });

  it("accepts the shapes 0038 returns", () => {
    expect(
      bad(true, [
        row("settle-roofing", "purged", ["exception:fact_attestations:26"]),
        row("vandenberg-roofing", "refused", ["keep"], null),
        row("pb-held-law", "absent", ["not_found"], null),
        row("alpha-roofing", "failed", ["sqlstate:P0001"]),
      ]),
    ).toBe("parsed");
  });
});

describe("the fake", () => {
  it("mirrors the dry run: refusals, absent slugs, blockers and the settle exception count; never deletes", async () => {
    const db = fakeDb();
    for (const slug of ["settle-roofing", "alpha-roofing", "vandenberg-roofing"]) await db.tenants.insert({ orgId: FAKE_NORTH_ORG_ID, slug });
    await db.factAttestations.insertConfirmation("settle-roofing", confirmation(["phone"]));
    const rows = await db.fixturePurge.run({
      execute: true,
      slugs: ["vandenberg-roofing", "someone-real", "pb-held-law", "alpha-roofing", "settle-roofing"],
    });
    expect(rows.map((r) => [r.slug, r.outcome, r.reasons])).toEqual([
      ["vandenberg-roofing", "refused", ["keep"]],
      ["someone-real", "refused", ["not_allowlisted"]],
      ["pb-held-law", "absent", ["not_found"]],
      ["alpha-roofing", "would_purge", []],
      ["settle-roofing", "skipped", ["fact_attestations", "exception_count_mismatch:1"]],
    ]);
    expect(db.counts()).toMatchObject({ tenants: 3, factAttestations: 1 });
  });
});

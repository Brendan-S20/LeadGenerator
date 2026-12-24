import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createDbClient } from "@/lib/providers/db/client";
import { pgHelpersOf, postgresDb } from "@/lib/providers/db/postgres";
import { postgresReplyAttemptStore, REPLY_ATTEMPTS_TABLE } from "./attempts";

/**
 * Issue #69: the postgres attempt store against a scripted PostgREST, and
 * migration 0090 as a file. 0090 is not applied; no request leaves the process.
 */

const ENV = { SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test_only_0123456789" };
const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SLUG = "alpha-plumbing";
const ATTEMPT = { reviewId: "r1", tenantSlug: SLUG, connectionId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", grantId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", textHash: "a".repeat(64), attemptedAt: "2026-11-12T03:00:00.000Z", sentAt: "2026-11-12T03:00:00.000Z" };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function harness(table: () => Response) {
  const requests: { method: string; params: URLSearchParams; prefer: string }[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/tenants")) return json([{ id: TENANT_ID }]);
    requests.push({ method: (init?.method ?? "GET").toUpperCase(), params: url.searchParams, prefer: new Headers(init?.headers).get("prefer") ?? "" });
    return table();
  }) as typeof fetch;
  const client = createDbClient({ env: ENV, fetchImpl, logger: () => undefined, sleep: async () => undefined, maxAttempts: 2 });
  return { store: postgresReplyAttemptStore(pgHelpersOf(postgresDb({ client, logger: () => undefined }))!), requests };
}

describe("postgresReplyAttemptStore", () => {
  it("open never overwrites an earlier record", async () => {
    const h = harness(() => json([]));
    expect(await h.store.open(ATTEMPT)).toBe(false);
    expect(h.requests[0]!.params.get("on_conflict")).toBe("tenant_id,review_id");
    expect(h.requests[0]!.prefer).toContain("resolution=ignore-duplicates");
  });

  it.each(["42P01", "PGRST205"])("with the table missing (%s): open and close throw, and nothing reads as open", async (code) => {
    const h = harness(() => json({ code, message: "no such table" }, 404));
    await expect(h.store.open(ATTEMPT)).rejects.toMatchObject({ name: "DbError" });
    await expect(h.store.close(SLUG, "r1")).rejects.toMatchObject({ name: "DbError" });
    expect(await h.store.get(SLUG, "r1")).toBeNull();
    expect(await h.store.list(SLUG)).toEqual([]);
    expect(await h.store.tenants()).toEqual([]);
  });

  it("any other read failure throws rather than reading as nothing open", async () => {
    const h = harness(() => json({ code: "42501", message: "permission denied" }, 403));
    await expect(h.store.get(SLUG, "r1")).rejects.toMatchObject({ name: "DbError" });
    await expect(h.store.tenants()).rejects.toMatchObject({ name: "DbError" });
  });

  it("claim is one conditional update of this tenant's record", async () => {
    const h = harness(() => json([{ review_id: "r1" }]));
    expect(await h.store.claim(SLUG, "r1", new Date("2026-11-12T04:00:00Z"), new Date("2026-11-12T04:10:00Z"))).toBe(true);
    expect(h.requests[0]!.method).toBe("PATCH");
    expect(h.requests[0]!.params.get("tenant_id")).toBe(`eq.${TENANT_ID}`);
    expect(h.requests[0]!.params.get("or")).toBe("(settling_until.is.null,settling_until.lt.2026-11-12T04:00:00.000Z)");
  });

  it("close deletes the one tenant's record", async () => {
    const h = harness(() => new Response(null, { status: 204 }));
    await h.store.close(SLUG, "r1");
    expect(h.requests[0]!.method).toBe("DELETE");
    expect(h.requests[0]!.params.get("tenant_id")).toBe(`eq.${TENANT_ID}`);
    expect(h.requests[0]!.params.get("review_id")).toBe("eq.r1");
  });
});

describe("0090_review_reply_attempts.sql", () => {
  const DIR = join(process.cwd(), "supabase/migrations");
  const SQL = readFileSync(join(DIR, "0090_review_reply_attempts.sql"), "utf8");
  const CODE = SQL.split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n");

  it("is the only 0090, says it is not applied, names the issue and carries a down", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0090_"))).toEqual(["0090_review_reply_attempts.sql"]);
    expect(SQL).toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/issue #69/);
    expect(SQL).toMatch(/-- DOWN \(by hand\)/);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it(`adds ${REPLY_ATTEMPTS_TABLE} only, service_role only, with no key to the review`, () => {
    expect(CODE).toContain(`create table if not exists public.${REPLY_ATTEMPTS_TABLE}`);
    expect(CODE).not.toMatch(/\b(insert into|update public|drop |truncate|create policy)/i);
    expect(CODE).not.toMatch(/references (public\.)?(reviews|review_replies)/);
    expect(CODE).toMatch(/enable row level security/);
    expect(CODE).toMatch(/revoke all on public\.review_reply_attempts from public, anon, authenticated, service_role;/);
  });
});

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GBP_CACHE_REVIEWS_RPC, GBP_REVOKE_CONNECTION_RPC, PURGE_GBP_CONTENT_RPC } from "./store-postgres";

/**
 * Migration 0062 (issue #64) checked as a file, without a database: the two
 * functions the postgres store calls, the guard they hold inside the
 * transaction (the condition on PR #161), and service-role-only execution.
 * Not applied; `store.pg.test.ts` is the scratch-cluster proof.
 */

const DIR = join(process.cwd(), "supabase/migrations");
const FILE = "0062_gbp_store_transactions.sql";
const SQL = readFileSync(join(DIR, FILE), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");
const STORE = readFileSync(join(process.cwd(), "src/app/_lib/gbp/store-postgres.ts"), "utf8");

const fn = (name: string): string => {
  const start = CODE.indexOf(`create or replace function public.${name}(`);
  expect(start, name).toBeGreaterThan(-1);
  const end = CODE.indexOf("end $$;", start);
  return CODE.slice(start, end);
};

describe("0062_gbp_store_transactions.sql", () => {
  it("is the only 0062, runs after what it needs, stays the one definition of its functions, says it is not applied, names the issue and carries a down", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0062_"))).toEqual([FILE]);
    const files = readdirSync(DIR).filter((f) => /^\d{4}_.*\.sql$/.test(f));
    const numbers = files.map((f) => Number(f.slice(0, 4)));
    // When written, 0062 was the highest on main; 0063 onward landed after it. What that pinned still holds:
    // no number is taken twice, 0062 sorts after 0046 and 0051 (its preconditions) and below the newest,
    // and no later file redefines the two guarded functions, except 0071 (issue #359) and 0089 (#69), which
    // replace gbp_cache_reviews' body keeping this guard and are checked by review-cache-migration.test.ts.
    const RECACHE = ["0071_review_cache_keeps_replies.sql", "0089_review_cache_reply_grant.sql"];
    expect(new Set(numbers).size).toBe(numbers.length);
    expect(files.some((f) => f.startsWith("0046_"))).toBe(true);
    expect(files.some((f) => f.startsWith("0051_"))).toBe(true);
    expect(Math.max(...numbers)).toBeGreaterThanOrEqual(62);
    for (const f of files.filter((f) => f !== FILE)) {
      const other = readFileSync(join(DIR, f), "utf8");
      expect(other, f).not.toMatch(/function\s+public\.gbp_revoke_connection\s*\(/i);
      if (!RECACHE.includes(f)) expect(other, f).not.toMatch(/function\s+public\.gbp_cache_reviews\s*\(/i);
    }
    expect(SQL).toMatch(/^-- 0062: /);
    expect(SQL).toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/issue #64/);
    expect(SQL).toMatch(/PR #161/);
    expect(SQL).toMatch(/-- DOWN \(by hand\)/);
    expect(SQL).toMatch(/--\s+drop function if exists public\.gbp_cache_reviews\(uuid, timestamptz, jsonb, jsonb\);/);
    expect(SQL).toMatch(/--\s+drop function if exists public\.gbp_revoke_connection\(uuid, timestamptz\);/);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
  });

  it("refuses to run before 0046 and 0051", () => {
    expect(CODE).toMatch(/table_name = 'reviews' and column_name = 'connection_id'/);
    expect(CODE).toMatch(/table_name = 'gbp_connections' and column_name = 'invite_id'/);
  });

  it("gbp_cache_reviews locks the connection row and refuses revoked and no_consent inside the transaction, before any write", () => {
    const body = fn("gbp_cache_reviews");
    expect(body).toMatch(/security definer/);
    expect(body).toMatch(/set search_path = ''/);
    const lock = body.indexOf("for update");
    const revoked = body.indexOf("if conn.revoked_at is not null then");
    const consent = body.indexOf("g.class = 'site_reviews'");
    // Compliance finding 2 on PR #199: the grant row is locked, not only read.
    expect(body).toMatch(/perform 1 from public\.consent_grants g[\s\S]*?for share;/);
    const firstWrite = Math.min(body.indexOf("delete from public.reviews"), body.indexOf("update public.gbp_connections"));
    expect(lock).toBeGreaterThan(-1);
    expect(revoked).toBeGreaterThan(lock);
    expect(consent).toBeGreaterThan(revoked);
    expect(firstWrite).toBeGreaterThan(consent);
    expect(body).toMatch(/return 'revoked'/);
    expect(body).toMatch(/return 'no_consent'/);
    expect(body).toMatch(/return 'not_found'/);
    expect(body).toMatch(/return 'cached'/);
    // The grant check reads the live row of the class, never a Google 'reviews' grant.
    expect(body).toMatch(/g\.class = 'site_reviews'\s+and g\.revoked_at is null/);
    expect(body).not.toMatch(/class = 'reviews'/);
    // Only the 0046 columns, and the fetch time is the caller's one value for every row.
    expect(body).toMatch(/insert into public\.reviews \(id, tenant_id, connection_id, author, rating, comment, created_at_google, owner_reply, fetched_at\)/);
    expect(body).toMatch(/snapshot_fetched_at = p_fetched_at/);
  });

  it("gbp_revoke_connection revokes, nulls the snapshot and deletes the cached reviews in the one function, keeping the first revoke time", () => {
    const body = fn("gbp_revoke_connection");
    expect(body).toMatch(/security definer/);
    expect(body).toMatch(/set search_path = ''/);
    expect(body).toMatch(/revoked_at = coalesce\(revoked_at, p_at\)/);
    expect(body).toMatch(/snapshot_fetched_at = null, new_review_uri = null, maps_uri = null, average_rating = null, total_review_count = null/);
    expect(body).toMatch(/delete from public\.reviews where connection_id = p_connection_id/);
  });

  it("only service_role may execute either function", () => {
    for (const sig of ["gbp_cache_reviews(uuid, timestamptz, jsonb, jsonb)", "gbp_revoke_connection(uuid, timestamptz)"]) {
      expect(CODE).toContain(`revoke all on function public.${sig} from public, anon, authenticated;`);
      expect(CODE).toContain(`grant execute on function public.${sig} to service_role;`);
    }
    expect(CODE).not.toMatch(/grant [^;]* to [^;]*\b(anon|authenticated|public)\b/i);
    expect(CODE).not.toMatch(/create table|alter table|create policy/i);
  });

  it("the store calls the functions by the file's names and argument names", () => {
    expect(GBP_CACHE_REVIEWS_RPC).toBe("gbp_cache_reviews");
    expect(GBP_REVOKE_CONNECTION_RPC).toBe("gbp_revoke_connection");
    expect(PURGE_GBP_CONTENT_RPC).toBe("purge_gbp_content");
    for (const arg of ["p_connection_id", "p_fetched_at", "p_reviews", "p_snapshot", "p_at"]) {
      expect(CODE, arg).toContain(arg);
      expect(STORE, arg).toContain(arg);
    }
    for (const key of ["new_review_uri", "maps_uri", "average_rating", "total_review_count", "created_at_google", "owner_reply"]) {
      expect(STORE, key).toContain(key);
    }
    expect(readFileSync(join(DIR, "0046_gbp_connections_per_location.sql"), "utf8")).toContain("function public.purge_gbp_content(p_cutoff timestamptz)");
    expect(STORE).toContain("p_cutoff");
  });
});

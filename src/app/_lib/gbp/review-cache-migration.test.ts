import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GBP_CACHE_REVIEWS_RPC } from "./store-postgres";

/**
 * Migration 0071 (issue #359, part of #69) checked as a file, without a
 * database: gbp_cache_reviews keeps 0062's guard and answers, and a refresh
 * no longer deletes every cached review, so a reply for a review that comes
 * back survives. Not applied; scripts/review-cache-replies-scratch-proof.sh
 * is the throwaway-cluster proof.
 */

const DIR = join(process.cwd(), "supabase/migrations");
const FILE = "0071_review_cache_keeps_replies.sql";
const SQL = readFileSync(join(DIR, FILE), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");
const BODY = (() => {
  const start = CODE.indexOf("create or replace function public.gbp_cache_reviews(");
  expect(start).toBeGreaterThan(-1);
  return CODE.slice(start, CODE.indexOf("end $$;", start));
})();

describe("0071_review_cache_keeps_replies.sql", () => {
  it("is the only 0071, not 0070, runs after 0053 and 0062, says it is not applied, names the issue and carries a down", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0071_"))).toEqual([FILE]);
    expect(readdirSync(DIR).some((f) => f.startsWith("0062_"))).toBe(true);
    expect(readdirSync(DIR).some((f) => f.startsWith("0053_"))).toBe(true);
    expect(SQL).toMatch(/^-- 0071: /);
    expect(SQL).toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/issue #359/);
    expect(SQL).toMatch(/-- DOWN \(by hand\)/);
    expect(SQL).toMatch(/REVIEW_REPLIES_LIVE must be false/);
    expect(CODE).toMatch(/to_regprocedure\('public\.gbp_cache_reviews\(uuid, timestamptz, jsonb, jsonb\)'\) is null/);
    expect(CODE).toMatch(/table_name = 'review_replies' and column_name = 'connection_id'/);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
    expect(CODE).not.toMatch(/create table|alter table|create policy|drop table|drop function/i);
  });

  it("keeps 0062's guard in order, before any write, and its four answers", () => {
    expect(GBP_CACHE_REVIEWS_RPC).toBe("gbp_cache_reviews");
    expect(BODY).toMatch(/security definer/);
    expect(BODY).toMatch(/set search_path = ''/);
    const lock = BODY.indexOf("for update");
    const revoked = BODY.indexOf("if conn.revoked_at is not null then");
    const consent = BODY.indexOf("g.class = 'site_reviews'");
    expect(BODY).toMatch(/perform 1 from public\.consent_grants g[\s\S]*?for share;/);
    const firstWrite = Math.min(
      ...["delete from public.reviews", "insert into public.reviews", "update public.gbp_connections"].map((w) => BODY.indexOf(w)),
    );
    expect(lock).toBeGreaterThan(-1);
    expect(revoked).toBeGreaterThan(lock);
    expect(consent).toBeGreaterThan(revoked);
    expect(firstWrite).toBeGreaterThan(consent);
    for (const answer of ["not_found", "revoked", "no_consent", "cached"]) expect(BODY).toContain(`return '${answer}'`);
    expect(BODY).not.toMatch(/class = 'reviews'/);
  });

  it("deletes only the reviews absent from the payload and updates a returning id in place", () => {
    // The bug: 0062's unconditional delete of the connection's whole cache.
    expect(BODY).not.toMatch(/delete from public\.reviews where connection_id = p_connection_id;/);
    expect(BODY).toMatch(
      /delete from public\.reviews r\s+where r\.connection_id = p_connection_id\s+and not exists \(\s*select 1 from jsonb_to_recordset\(p_reviews\) as p\(id text\) where p\.id = r\.id\s*\)/,
    );
    expect(BODY).toMatch(/insert into public\.reviews \(id, tenant_id, connection_id, author, rating, comment, created_at_google, owner_reply, fetched_at\)/);
    expect(BODY).toMatch(/on conflict \(id\) do update/);
    for (const col of ["author", "rating", "comment", "created_at_google", "owner_reply", "fetched_at"]) {
      expect(BODY, col).toMatch(new RegExp(`${col} = excluded\\.${col}`));
    }
    expect(BODY).toMatch(/where public\.reviews\.connection_id = p_connection_id;/);
    // An id cached under another connection is refused before any review write.
    const refuse = BODY.indexOf("is cached under another connection");
    expect(refuse).toBeGreaterThan(-1);
    expect(refuse).toBeLessThan(BODY.indexOf("delete from public.reviews"));
    expect(BODY).not.toMatch(/review_replies/);
  });

  it("only service_role may execute it", () => {
    const sig = "gbp_cache_reviews(uuid, timestamptz, jsonb, jsonb)";
    expect(CODE).toContain(`revoke all on function public.${sig} from public, anon, authenticated;`);
    expect(CODE).toContain(`grant execute on function public.${sig} to service_role;`);
    expect(CODE).not.toMatch(/grant [^;]* to [^;]*\b(anon|authenticated|public)\b/i);
  });
});

describe("0089_review_cache_reply_grant.sql", () => {
  const next = readFileSync(join(DIR, "0089_review_cache_reply_grant.sql"), "utf8");
  const code = next.split("\n").map((line) => line.replace(/--.*$/, "")).join("\n");

  it("is 0071's function with only the consent check widened and pre-grant reviews left out on the reply grant alone", () => {
    expect(next).toMatch(/NOT APPLIED/);
    const body = code.slice(code.indexOf("create or replace function public.gbp_cache_reviews("), code.indexOf("end $$;", code.indexOf("create or replace function")));
    const widened = "(g.class = 'site_reviews' or (g.class = 'reviews' and p_snapshot is null))";
    expect(body).toContain(widened);
    const from = body.indexOf("if not exists (\n    select 1 from public.consent_grants g");
    const added = body.slice(from, body.indexOf("end if;", from) + "end if;".length);
    expect(added).toContain("g.class = 'site_reviews' and g.revoked_at is null");
    expect(added).toContain("public.review_replies");
    expect(from).toBeGreaterThan(body.indexOf("return 'no_consent'"));
    expect(body.replace(added, "").replace(widened, "g.class = 'site_reviews'").replace(/\s+/g, " ")).toBe(BODY.replace(/\s+/g, " "));
    expect(code).toContain("revoke all on function public.gbp_cache_reviews(uuid, timestamptz, jsonb, jsonb) from public, anon, authenticated;");
    expect(code).toContain("grant execute on function public.gbp_cache_reviews(uuid, timestamptz, jsonb, jsonb) to service_role;");
  });
});

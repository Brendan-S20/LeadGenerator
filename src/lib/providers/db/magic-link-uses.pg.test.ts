/**
 * The real `postgresDb().magicLinkUses` against migration 0015 on scratch
 * Postgres, through PostgREST 12, the way the live project serves it (INV-28
 * ruling 2026-09-27, single-use magic links). This is the run that proves the
 * ignore-duplicates insert answers "did this call insert" under 0015's grants
 * (service_role insert and select, plus 0068's delete for the expiry sweep), that racing consumes of one
 * link have exactly one winner, and that the app's own store
 * (`src/app/_lib/accounts/magic-link-use.ts`) picks the method up off `Db` by
 * name with no change on its side. Skips loudly without a cluster.
 */

import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { consumeMagicLink, magicLinkTokenHash, postgresMagicLinkUseStore } from "@/app/_lib/accounts/magic-link-use";

const config = requireScratchOrAnnounceSkip("providers/db/magic-link-uses.pg.test.ts");

const EXPIRES = "2026-09-27T12:15:00.000Z";

describe.skipIf(!config)("magicLinkUses on scratch Postgres with 0015", () => {
  const stack = useScratchStack(config);

  it("the first consume inserts and is true; every later one is false; the row holds the digest and expiry only", async () => {
    const s = stack();
    const hash = "e".repeat(64);
    expect(await s.db.magicLinkUses.consume(hash, EXPIRES)).toBe(true);
    expect(await s.db.magicLinkUses.consume(hash, EXPIRES)).toBe(false);
    expect(await s.db.magicLinkUses.consume(hash, "2027-01-01T00:00:00.000Z")).toBe(false);
    const rows = await s.sql<{ token_hash: string; expires_at: string; used: boolean }>(
      "select token_hash, (expires_at at time zone 'UTC')::text as expires_at, used_at is not null as used from magic_link_uses",
    );
    expect(rows).toEqual([{ token_hash: hash, expires_at: "2026-09-27 12:15:00", used: true }]);
  });

  it("twenty racing consumes of one digest through PostgREST: exactly one wins", async () => {
    const s = stack();
    const hash = "f".repeat(64);
    const results = await Promise.all(Array.from({ length: 20 }, () => s.db.magicLinkUses.consume(hash, EXPIRES)));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await s.sql("select count(*)::int as n from magic_link_uses")).toEqual([{ n: 1 }]);
  });

  it("the schema's own CHECK backs the adapter's: a non-hex digest never lands", async () => {
    const s = stack();
    await expect(s.sql(`insert into magic_link_uses (token_hash, expires_at) values ('${"A".repeat(64)}', now())`)).rejects.toThrow();
    await expect(s.db.magicLinkUses.consume("A".repeat(64), EXPIRES)).rejects.toMatchObject({ kind: "invalid_request" });
    expect(await s.sql("select count(*)::int as n from magic_link_uses")).toEqual([{ n: 0 }]);
  });

  it("service_role holds select, insert and the sweep's delete, never update or truncate", async () => {
    const s = stack();
    const privileges = await s.sql<{ p: string; has: boolean }>(
      `select p, has_table_privilege('service_role', 'public.magic_link_uses', p) as has
         from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as p order by p`,
    );
    expect(privileges).toEqual([
      { p: "DELETE", has: true },
      { p: "INSERT", has: true },
      { p: "SELECT", has: true },
      { p: "TRUNCATE", has: false },
      { p: "UPDATE", has: false },
    ]);
  });

  it("a used link stays used: the sweep drops a row only once its link has expired", async () => {
    const s = stack();
    const hash = "d".repeat(64);
    const expiresAt = Date.parse(EXPIRES);
    expect(await s.db.magicLinkUses.consume(hash, EXPIRES)).toBe(true);
    expect(await s.db.magicLinkUses.deleteExpired(new Date(expiresAt - 1).toISOString())).toBe(0);
    expect(await s.db.magicLinkUses.consume(hash, EXPIRES)).toBe(false);
    // At its expiry the row goes; `verifyMagicLink` refuses that token as expired from the same instant.
    expect(await s.db.magicLinkUses.deleteExpired(EXPIRES)).toBe(1);
    expect(await s.sql("select count(*)::int as n from magic_link_uses")).toEqual([{ n: 0 }]);
  });

  it("the app's store picks the method up off Db by name: a real link signs in once, then is `used`", async () => {
    const s = stack();
    const store = postgresMagicLinkUseStore(s.db);
    expect(store).not.toBeNull();
    const token = "v1.alpha-drains.owner%40example.com.1790000000.signature";
    const expiresAt = new Date(EXPIRES);
    expect(await consumeMagicLink(token, expiresAt, store)).toEqual({ ok: true });
    expect(await consumeMagicLink(token, expiresAt, store)).toEqual({ ok: false, reason: "used" });
    // Stored as the SHA-256 of the token, never the token.
    const [row] = await s.sql<{ token_hash: string }>("select token_hash from magic_link_uses");
    expect(row).toEqual({ token_hash: magicLinkTokenHash(token) });
    expect(JSON.stringify(await s.sql("select * from magic_link_uses"))).not.toContain("alpha-drains");
  });
});

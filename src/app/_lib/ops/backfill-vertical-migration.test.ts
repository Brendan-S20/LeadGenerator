import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { INTAKE_TRADES } from "@/app/_lib/intake/schema";

/**
 * Issue #221: 0067's trade_pack VALUES list mirrors INTAKE_TRADES, the one
 * trade-to-pack map. SQL cannot import TypeScript, so this keeps the copy
 * honest: one entry added, dropped or changed on either side fails here. It
 * also pins the gate header, so the file never reads as safe to apply.
 */

const FILE = join(process.cwd(), "supabase/migrations/0067_backfill_tenant_vertical.sql");
const sql = readFileSync(FILE, "utf8");

describe("0067 backfill of tenants.vertical", () => {
  it("opens with the migration gate: needs-brendan, NOT APPLIED", () => {
    const head = sql.split("\n").slice(0, 4).join("\n");
    expect(head).toContain("MIGRATION GATE: needs-brendan, NOT APPLIED.");
  });

  it("maps exactly the trades INTAKE_TRADES maps, to the same packs", () => {
    const block = /with trade_pack \(trade, pack\) as \(\s*values([\s\S]*?)\n\s*\),/.exec(sql);
    expect(block).not.toBeNull();
    const pairs = [...block![1]!.matchAll(/\('([a-z_]+)', '([a-z_]+)'\)/g)].map((m) => [m[1], m[2]]);
    expect(pairs).toEqual(INTAKE_TRADES.map((t) => [t.id, t.pack]));
  });

  it("only fills a null vertical, and never Detroit Doo Disposal", () => {
    expect(sql).toMatch(/where t\.vertical is null/);
    expect(sql).toMatch(/and t\.vertical is null\s+returning/);
    expect(sql).toContain("t.slug not like 'detroit-doo%'");
    expect(sql).toContain("t.business_name not ilike '%doo disposal%'");
  });

  it("is data only and runs inside the caller's transaction", () => {
    const body = sql.replace(/^--.*$/gm, "");
    expect(body).not.toMatch(/\b(begin;|commit;|alter table|create table|drop |concurrently)\b/i);
  });
});

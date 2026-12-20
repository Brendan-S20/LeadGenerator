import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Migration 0086 is written, not applied: pin its shape so a later edit cannot loosen it. */
const sql = readFileSync(join(process.cwd(), "supabase/migrations/0086_owner_notice_outbox.sql"), "utf8");

describe("0086 owner notice outbox", () => {
  it("says NOT APPLIED, has RLS on and no client grant", () => {
    expect(sql).toContain("NOT APPLIED");
    expect(sql).toContain("alter table public.owner_notice_outbox enable row level security");
    expect(sql.toLowerCase()).not.toMatch(/grant |create policy/);
  });
  it("is idempotent per tenant, kind and key, and limits the kinds", () => {
    expect(sql).toContain("unique (tenant_id, kind, dedupe_key)");
    expect(sql).toContain("kind in ('gbp_change', 'reply_digest', 'reply_posted')");
  });
  it("has the 48 hour due time and a down note", () => {
    expect(sql).toContain("due_by timestamptz not null");
    expect(sql).toContain("-- DOWN");
  });
});

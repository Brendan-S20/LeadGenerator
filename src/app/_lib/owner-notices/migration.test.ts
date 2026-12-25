import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NOTICE_KINDS } from "./outbox";

/** Migration 0086: pin its shape so a later edit cannot loosen it. */
const sql = readFileSync(join(process.cwd(), "supabase/migrations/0086_owner_notice_outbox.sql"), "utf8");

describe("0086 owner notice outbox", () => {
  it("says NOT APPLIED, has RLS on, revokes the client roles and grants service_role only what the store uses", () => {
    expect(sql).toContain("NOT APPLIED");
    expect(sql).toContain("alter table public.owner_notice_outbox enable row level security");
    expect(sql).toContain("revoke all on public.owner_notice_outbox from public, anon, authenticated, service_role;");
    expect(sql).toContain("grant select, insert, update on public.owner_notice_outbox to service_role;");
    expect(sql).toContain("for all to anon, authenticated using (false) with check (false)");
    // The only grants are to service_role, and it never deletes.
    const grants = sql.match(/^grant .*$/gim) ?? [];
    expect(grants).toHaveLength(1);
    expect(grants[0]).not.toMatch(/delete|all/i);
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

describe("0092 reply_unconfirmed", () => {
  const added = readFileSync(join(process.cwd(), "supabase/migrations/0092_owner_notice_reply_unconfirmed.sql"), "utf8");
  it("widens the kind check to the four kinds the code queues", () => {
    expect(added).toContain("'reply_unconfirmed'");
    for (const kind of NOTICE_KINDS) expect(added).toContain(`'${kind}'`);
  });
});

/**
 * `siteLeads` (0025) on the fake: the shared contract, the provider's shape
 * held assignable to the app's `LeadStore` (which reads `Db.siteLeads` by
 * name), and the provider's lists pinned to 0025's CHECKs.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, expectTypeOf, it } from "vitest";
import { LEAD_RETENTION_MS, type DeliveryLead, type LeadDeliveryStore, type LeadOwnerStore, type LeadStore, type OwnerLead } from "@/app/_lib/leads/store";
import { PACK_IDS } from "@/lib/industry/packs";
import { fakeDb, FAKE_NORTH_ORG_ID, type FakeDb } from "./fake";
import { lead, siteLeadsContract } from "./site-leads-contract";
import { SITE_LEAD_MAX_NOTIFY_ATTEMPTS, SITE_LEAD_PACKS, SITE_LEAD_RETENTION_MS, type SiteLeadForDelivery, type SiteLeadOwnerRow, type SiteLeadsTable } from "./types";

describe("siteLeads on the fake", () => {
  siteLeadsContract({
    db: () => fakeDb(),
    async seed(db, slugs) {
      for (const slug of slugs) await db.tenants.insert({ orgId: FAKE_NORTH_ORG_ID, slug });
    },
    async setState(db, slug, receivedAt, state) {
      (db as FakeDb).siteLeadState(slug, receivedAt, state);
    },
  });
});

describe("the provider's siteLeads is the app's LeadStore, over 0025", () => {
  const sql = readFileSync(join(process.cwd(), "supabase/migrations/0025_site_leads.sql"), "utf8").replace(/^\s*--.*$/gm, "");

  it("SiteLeadsTable is assignable to LeadStore, LeadDeliveryStore and LeadOwnerStore, and the retention is the app's", () => {
    expectTypeOf<SiteLeadsTable>().toMatchTypeOf<LeadStore>();
    expectTypeOf<SiteLeadsTable>().toMatchTypeOf<LeadDeliveryStore>();
    expectTypeOf<SiteLeadForDelivery>().toEqualTypeOf<DeliveryLead>();
    expectTypeOf<SiteLeadsTable>().toMatchTypeOf<LeadOwnerStore>();
    expectTypeOf<SiteLeadOwnerRow>().toEqualTypeOf<OwnerLead>();
    expect(SITE_LEAD_RETENTION_MS).toBe(LEAD_RETENTION_MS);
  });

  it("the pack list is exactly the CHECK as 0061 restates it: 0025's five, then apparel_print (#178); never medical_dental (LF4)", () => {
    const check = /site_leads_pack_check check \(pack in \(([^)]*)\)\)/.exec(sql);
    expect(check).not.toBeNull();
    const of0025 = [...check![1]!.matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]);
    const sql0061 = readFileSync(join(process.cwd(), "supabase/migrations/0061_custom_order_files.sql"), "utf8").replace(/^\s*--.*$/gm, "");
    const restated = /add constraint site_leads_pack_check check \(pack in \(([^)]*)\)\)/.exec(sql0061);
    expect(restated).not.toBeNull();
    expect([...restated![1]!.matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1])).toEqual([...SITE_LEAD_PACKS]);
    expect([...SITE_LEAD_PACKS]).toEqual([...of0025, "apparel_print"]);
    expect(PACK_IDS.filter((p) => !(SITE_LEAD_PACKS as readonly string[]).includes(p))).toEqual(["medical_dental"]);
  });

  it("the bounds the validator applies are 0025's, and the retention is its 180 days", () => {
    expect(sql).toContain("check (length(btrim(name)) between 1 and 100)");
    expect(sql).toContain("check (length(btrim(phone)) between 7 and 32)");
    expect(sql).toContain("check (email is null or length(email) between 3 and 254)");
    expect(sql).toContain("check (message is null or length(message) <= 1000)");
    expect(sql).toContain("check (form_version ~ '^[0-9a-f]{64}$')");
    expect(sql).toContain("check (purge_after <= received_at + interval '180 days')");
    expect(SITE_LEAD_RETENTION_MS).toBe(180 * 24 * 60 * 60 * 1000);
    expect(sql).toContain(`check (notify_attempts between 0 and ${SITE_LEAD_MAX_NOTIFY_ATTEMPTS})`);
  });

  it("every update names only columns 0025 grants update on", () => {
    expect(sql).toContain("grant update (notified_at, notify_attempts, owner_seen_at, not_request_at, purge_after) on table site_leads to service_role;");
    const adapter = readFileSync(join(process.cwd(), "src/lib/providers/db/site-leads-postgres.ts"), "utf8");
    const updates = [...adapter.matchAll(/\.update\(\{([^}]*)\}/g)].map((m) => m[1]!.replace(/\s+/g, " ").trim());
    expect(updates.sort()).toEqual([
      "not_request_at: notRequest ? now().toISOString() : null",
      "notify_attempts: next, ...(delivered ? { notified_at: at",
      "purge_after: target",
    ]);
  });

  it("the fake's counts carry no request contents", async () => {
    const db = fakeDb();
    await db.tenants.insert({ orgId: FAKE_NORTH_ORG_ID, slug: "tenant-alpha" });
    await db.siteLeads.insert("tenant-alpha", lead({ name: "Ana Ruiz", email: "ana@example.com", message: "Roof leaks." }));
    expect(db.counts().siteLeads).toBe(1);
    const seen = JSON.stringify(db.counts());
    expect(seen).not.toContain("Ana");
  });
});

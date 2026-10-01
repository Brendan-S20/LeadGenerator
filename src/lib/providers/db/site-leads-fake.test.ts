/**
 * `siteLeads` (0025) on the fake: the shared contract, the provider's shape
 * held assignable to the app's `LeadStore` (which reads `Db.siteLeads` by
 * name), and the provider's lists pinned to 0025's CHECKs.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, expectTypeOf, it } from "vitest";
import { LEAD_RETENTION_MS, type LeadStore } from "@/app/_lib/leads/store";
import { PACK_IDS } from "@/lib/industry/packs";
import { fakeDb, FAKE_NORTH_ORG_ID, type FakeDb } from "./fake";
import { lead, siteLeadsContract } from "./site-leads-contract";
import { SITE_LEAD_PACKS, SITE_LEAD_RETENTION_MS, type SiteLeadsTable } from "./types";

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

  it("SiteLeadsTable is assignable to LeadStore, and the retention is the app's", () => {
    expectTypeOf<SiteLeadsTable>().toMatchTypeOf<LeadStore>();
    expect(SITE_LEAD_RETENTION_MS).toBe(LEAD_RETENTION_MS);
  });

  it("the pack list is exactly 0025's CHECK: every pack but medical_dental (LF4)", () => {
    const check = /site_leads_pack_check check \(pack in \(([^)]*)\)\)/.exec(sql);
    expect(check).not.toBeNull();
    expect([...check![1]!.matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1])).toEqual([...SITE_LEAD_PACKS]);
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
  });

  it("the fake keeps only what the counts and the purge read: no request contents are held", async () => {
    const db = fakeDb();
    await db.tenants.insert({ orgId: FAKE_NORTH_ORG_ID, slug: "tenant-alpha" });
    await db.siteLeads.insert("tenant-alpha", lead({ name: "Ana Ruiz", email: "ana@example.com", message: "Roof leaks." }));
    expect(db.counts().siteLeads).toBe(1);
    const seen = JSON.stringify(db.counts());
    expect(seen).not.toContain("Ana");
  });
});

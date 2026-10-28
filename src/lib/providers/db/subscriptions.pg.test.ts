/**
 * The real `postgresDb().subscriptions` against migration 0018 on scratch
 * Postgres, through PostgREST 12 (sprint 2026-09-27-hh wave C; docs/03 INV-28,
 * "Ruling 2026-09-27 (sprint hh), the live billing lines", the key and
 * condition (a)). Proves the column is nullable with no default, that the
 * adapter writes true, false and null and reads each back, that a row written
 * before the flag existed reads null, that a missing flag is refused before
 * anything is written, and that the `receipts` ledger holds both row variants
 * with their own flags and refuses a row it could not read back. One case
 * runs the app's own store unchanged (`src/app/_lib/billing/store.ts`), which
 * already hands `live` to the upsert. Skips loudly without a cluster.
 */

import { afterAll, describe, expect, it, vi } from "vitest";
import { tierById } from "@/lib/providers/billing";
import { requireScratchOrAnnounceSkip, useScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { ensureTenant } from "@/app/_lib/testing/store-backend";
import { emptySubscription, loadSubscription, saveSubscription, subscriptionSlugsByOwnerEmail } from "@/app/_lib/billing/store";
import type { ReceiptRow, SubscriptionFields } from "./types";

const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "postgres";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

const config = requireScratchOrAnnounceSkip("providers/db/subscriptions.pg.test.ts");

const SLUG = "acme-hvac";

const FIELDS: SubscriptionFields = {
  state: "active",
  ownerEmail: null,
  accountId: null,
  claimedAt: null,
  tier: "growth",
  startedAt: "2026-09-21T12:00:00.000Z",
  billingAnchorDay: 21,
  currentPeriodEnd: "2026-10-21T00:00:00.000Z",
  canceledAt: null,
  publishedAt: "2026-09-21T12:00:00.000Z",
  activeSessionId: "cs_test_1",
  live: null,
};

const CHECKOUT: ReceiptRow = { key: "checkout.completed:cs_test_1:2026-09-21T12:00:00.000Z", type: "checkout.completed", at: "2026-09-21T12:00:00.000Z", tier: "growth", priceUsd: tierById("growth").priceUsd, test: true, live: false };
const INVOICE: ReceiptRow = { key: "invoice.paid:in_1", type: "invoice.paid", at: "2026-10-21T12:00:04.000Z", invoiceId: "in_1", amountPaidCents: tierById("growth").priceUsd * 100, currency: "usd", tier: "growth", live: false };

describe.skipIf(!config)("subscriptions.live and the receipts ledger on scratch Postgres with 0018", () => {
  const stack = useScratchStack(config);

  it("0018: subscriptions.live is a nullable boolean with no default", async () => {
    const rows = await stack().sql<{ data_type: string; is_nullable: string; column_default: string | null }>(
      "select data_type, is_nullable, column_default from information_schema.columns where table_schema = 'public' and table_name = 'subscriptions' and column_name = 'live'",
    );
    expect(rows).toEqual([{ data_type: "boolean", is_nullable: "YES", column_default: null }]);
  });

  it("writes true, false and null, and reads each back from the row as written", async () => {
    const s = stack();
    await ensureTenant(SLUG, s.db);
    for (const live of [true, false, null] as const) {
      expect((await s.db.subscriptions.upsert(SLUG, { ...FIELDS, live })).live).toBe(live);
      expect((await s.db.subscriptions.getBySlug(SLUG))?.live).toBe(live);
      expect(await s.sql("select live from subscriptions")).toEqual([{ live }]);
      expect((await s.db.subscriptions.listForOps()).map((r) => r.live)).toEqual([live]);
    }
  });

  it("a row written before the flag existed reads null, never a guess", async () => {
    const s = stack();
    await ensureTenant(SLUG, s.db);
    await s.sqlAs("postgres", `insert into subscriptions (tenant_id, state) select id, 'active' from tenants where slug = '${SLUG}';`);
    expect((await s.db.subscriptions.getBySlug(SLUG))?.live).toBeNull();
  });

  it("a missing flag is refused before any write; the stored flag is untouched", async () => {
    const s = stack();
    await ensureTenant(SLUG, s.db);
    await s.db.subscriptions.upsert(SLUG, { ...FIELDS, live: true });
    const { live: _omit, ...withoutLive } = FIELDS;
    await expect(s.db.subscriptions.upsert(SLUG, { ...withoutLive, state: "canceled" } as unknown as SubscriptionFields)).rejects.toMatchObject({ kind: "invalid_request" });
    expect(await s.sql("select state, live from subscriptions")).toEqual([{ state: "active", live: true }]);
  });

  it("the receipts ledger holds a test checkout row and an invoice.paid row with their own flags, idempotent by key", async () => {
    const s = stack();
    await ensureTenant(SLUG, s.db);
    await s.db.subscriptions.upsert(SLUG, FIELDS);
    expect(await s.db.subscriptions.appendReceipt(SLUG, CHECKOUT)).toEqual({ appended: true });
    expect(await s.db.subscriptions.appendReceipt(SLUG, INVOICE)).toEqual({ appended: true });
    expect(await s.db.subscriptions.appendReceipt(SLUG, { ...INVOICE, amountPaidCents: 1 })).toEqual({ appended: false });
    const live: ReceiptRow = { ...INVOICE, key: "invoice.paid:in_2", invoiceId: "in_2", tier: null, live: true };
    expect(await s.db.subscriptions.appendReceipt(SLUG, live)).toEqual({ appended: true });
    expect((await s.db.subscriptions.getBySlug(SLUG))?.receipts).toEqual([CHECKOUT, INVOICE, live]);
    const [stored] = await s.sql<{ receipts: unknown[] }>("select receipts from subscriptions");
    expect(stored?.receipts).toEqual([CHECKOUT, INVOICE, live]);
  });

  it("a row the read could not parse back is refused before any write, so the record stays readable", async () => {
    const s = stack();
    await ensureTenant(SLUG, s.db);
    await s.db.subscriptions.upsert(SLUG, FIELDS);
    for (const bad of [{ ...CHECKOUT, live: true }, { ...INVOICE, live: undefined }, { ...INVOICE, currency: "USD" }]) {
      await expect(s.db.subscriptions.appendReceipt(SLUG, bad as ReceiptRow)).rejects.toMatchObject({ kind: "invalid_request" });
    }
    expect(await s.sql("select jsonb_array_length(receipts) as n from subscriptions")).toEqual([{ n: 0 }]);
    expect((await s.db.subscriptions.getBySlug(SLUG))?.receipts).toEqual([]);
  });

  it("the app's store, unchanged, now persists the record's live flag through the adapter", async () => {
    const s = stack();
    await ensureTenant(SLUG, s.db);
    await saveSubscription({ ...emptySubscription(SLUG), state: "claimed", live: false });
    expect((await loadSubscription(SLUG)).live).toBe(false);
    await saveSubscription({ ...(await loadSubscription(SLUG)), live: null });
    expect((await loadSubscription(SLUG)).live).toBeNull();
    expect(await s.sql("select live from subscriptions")).toEqual([{ live: null }]);
  });
  it("issue #85: slugsByOwnerEmail returns the owned slugs only, by the normalized address, through the app's store too", async () => {
    const s = stack();
    for (const slug of ["acme-hvac", "acme-plumbing", "other-roofing"]) await ensureTenant(slug, s.db);
    await s.db.subscriptions.upsert("acme-hvac", { ...FIELDS, ownerEmail: "owner@acme.test" });
    await s.db.subscriptions.upsert("acme-plumbing", { ...FIELDS, ownerEmail: "owner@acme.test" });
    await s.db.subscriptions.upsert("other-roofing", { ...FIELDS, ownerEmail: "someone@else.test" });
    expect(await s.db.subscriptions.slugsByOwnerEmail(" Owner@ACME.test ")).toEqual(["acme-hvac", "acme-plumbing"]);
    expect(await s.db.subscriptions.slugsByOwnerEmail("nobody@acme.test")).toEqual([]);
    expect(await subscriptionSlugsByOwnerEmail("owner@acme.test")).toEqual(["acme-hvac", "acme-plumbing"]);
  });
});

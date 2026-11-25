import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeDb, FAKE_NORTH_ORG_ID, type FakeDb } from "@/lib/providers/db/fake";
import type { SubscriptionFields } from "@/lib/providers/db/types";
import { ensureTenant, TEST_BACKEND, useStoreBackend } from "@/app/_lib/testing/store-backend";
import { holdsPlan, normalizeOwnerEmail, PLAN_HELD_STATES, sameBusiness } from "./same-business";
import { appendProcessedEventKey, businessPlanHeldElsewhere, emptySubscription, loadSubscription, overwriteSubscription } from "./store";

/**
 * Issue #38: the definition of "the same business", and the store read the
 * checkout guard asks (files, or the database fake on a postgres-backend run),
 * and the database fake's own method.
 */

describe("sameBusiness", () => {
  it("matches on the owner email, trimmed and without case", () => {
    expect(sameBusiness({ ownerEmail: " Owner@Acme.TEST", placeId: null }, { ownerEmail: "owner@acme.test ", placeId: null })).toBe(true);
    expect(sameBusiness({ ownerEmail: "owner@acme.test", placeId: null }, { ownerEmail: "other@acme.test", placeId: null })).toBe(false);
    expect(normalizeOwnerEmail("  ")).toBeNull();
    expect(normalizeOwnerEmail(null)).toBeNull();
  });

  it("matches on the Google place id only when both tenants carry one", () => {
    expect(sameBusiness({ ownerEmail: "a@x.test", placeId: "ChIJsame" }, { ownerEmail: "b@x.test", placeId: "ChIJsame" })).toBe(true);
    expect(sameBusiness({ ownerEmail: "a@x.test", placeId: "ChIJsame" }, { ownerEmail: "b@x.test", placeId: null })).toBe(false);
    expect(sameBusiness({ ownerEmail: "a@x.test", placeId: null }, { ownerEmail: "b@x.test", placeId: null })).toBe(false);
    expect(sameBusiness({ ownerEmail: null, placeId: " " }, { ownerEmail: null, placeId: " " })).toBe(false);
  });

  it("two empty identities are never the same business", () => {
    expect(sameBusiness({ ownerEmail: null, placeId: null }, { ownerEmail: null, placeId: null })).toBe(false);
  });

  it("a plan is held while active or past due (a Stripe pause stays active on the record)", () => {
    expect(PLAN_HELD_STATES).toEqual(["active", "past_due"]);
    expect(["none", "claimed", "active", "past_due", "canceled"].filter((s) => holdsPlan(s as never))).toEqual(["active", "past_due"]);
  });
});

describe("businessPlanHeldElsewhere, the store read", () => {
  useStoreBackend();
  let dir: string;
  let saved: string | undefined;

  beforeEach(() => {
    saved = process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR;
    dir = mkdtempSync(join(tmpdir(), "northlight-same-business-"));
    process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = dir;
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    if (saved === undefined) delete process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR;
    else process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = saved;
  });

  async function seed(slug: string, state: "claimed" | "active" | "past_due" | "canceled", ownerEmail: string | null): Promise<void> {
    await ensureTenant(slug);
    await overwriteSubscription({ ...emptySubscription(slug), state, ownerEmail });
  }

  it("is true only for another tenant of the same owner with a held plan", async () => {
    await seed("mine-roofing", "claimed", "owner@mine.test");
    expect(await businessPlanHeldElsewhere("mine-roofing", ["owner@mine.test"])).toBe(false);

    await seed("other-roofing", "canceled", "owner@mine.test");
    expect(await businessPlanHeldElsewhere("mine-roofing", ["owner@mine.test"])).toBe(false);

    await seed("third-roofing", "active", "someone@else.test");
    expect(await businessPlanHeldElsewhere("mine-roofing", ["owner@mine.test"])).toBe(false);

    await seed("other-roofing", "past_due", "owner@mine.test");
    expect(await businessPlanHeldElsewhere("mine-roofing", ["OWNER@mine.test", null])).toBe(true);
    expect(await businessPlanHeldElsewhere("mine-roofing", [null])).toBe(false);
  });

  it("never counts the slug's own plan", async () => {
    await seed("mine-roofing", "active", "owner@mine.test");
    expect(await businessPlanHeldElsewhere("mine-roofing", ["owner@mine.test"])).toBe(false);
  });

  it("appendProcessedEventKey adds one ledger key, once, and leaves the plan's fields alone", async () => {
    await seed("mine-roofing", "active", "owner@mine.test");
    const before = await loadSubscription("mine-roofing");
    expect(await appendProcessedEventKey("mine-roofing", "receipt_email:cs_test_1")).toBe(true);
    expect(await appendProcessedEventKey("mine-roofing", "receipt_email:cs_test_1")).toBe(false);
    expect(await loadSubscription("mine-roofing")).toEqual({ ...before, processedEventKeys: ["receipt_email:cs_test_1"] });
  });

  it("runs on the backend this suite was given", () => {
    expect(["files", "postgres"]).toContain(TEST_BACKEND);
  });
});

describe("fakeDb subscriptions.planHeldElsewhere", () => {
  const fields = (state: SubscriptionFields["state"], ownerEmail: string | null): SubscriptionFields => ({
    live: false,
    state,
    ownerEmail,
    accountId: null,
    claimedAt: null,
    tier: null,
    startedAt: null,
    billingAnchorDay: null,
    currentPeriodEnd: null,
    canceledAt: null,
    publishedAt: null,
    activeSessionId: null,
  });

  async function db(): Promise<FakeDb> {
    const d = fakeDb();
    for (const slug of ["mine-roofing", "other-roofing"]) await d.tenants.insert({ orgId: FAKE_NORTH_ORG_ID, slug });
    return d;
  }

  it("answers by owner email and held state, never the slug's own row", async () => {
    const d = await db();
    await d.subscriptions.upsert("mine-roofing", fields("active", "owner@mine.test"));
    expect(await d.subscriptions.planHeldElsewhere("mine-roofing", ["owner@mine.test"])).toBe(false);
    await d.subscriptions.upsert("other-roofing", fields("canceled", "owner@mine.test"));
    expect(await d.subscriptions.planHeldElsewhere("mine-roofing", ["owner@mine.test"])).toBe(false);
    await d.subscriptions.upsert("other-roofing", fields("active", "Owner@Mine.test"));
    expect(await d.subscriptions.planHeldElsewhere("mine-roofing", [" owner@MINE.test"])).toBe(true);
    expect(await d.subscriptions.planHeldElsewhere("mine-roofing", ["someone@else.test"])).toBe(false);
  });
});

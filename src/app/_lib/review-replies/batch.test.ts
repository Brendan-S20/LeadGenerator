import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { GBP_ENABLED } from "@/app/_lib/gbp/flag";
import { GROWTH_SMS_ALERTS_LIVE } from "@/app/_lib/growth-sms/flag";
import { SMS_TEXT_BACK_LIVE } from "@/app/_lib/sms/flag";
import { REVIEW_REPLIES_LIVE } from "./flag";
import { REVIEW_BATCH_BUDGET_MS } from "./batch-budget";
import { defaultReviewDraftBatchDeps, runReviewDraftBatch, type BatchTenant, type ReviewDraftBatchDeps } from "./batch";
import { ACCOUNT_URL, connected, NOW, SLUG } from "./testing";

/**
 * Issue #69, dark: the unscheduled sync-then-draft batch. Fakes only: the
 * fake Business Profile, the memory stores. No email sender exists anywhere
 * in these deps, no model drafter, no Twilio.
 */

const ARGS = { tier: "command" as const, pack: "trades_replacement" as const, businessName: "Woodward Plumbing", services: ["Water heaters"], ownerEmail: "owner@woodwardplumbing.test", accountUrl: ACCOUNT_URL };
const TENANTS: readonly BatchTenant[] = [{ tenantSlug: SLUG, args: ARGS }];

async function fakes(over: Partial<ReviewDraftBatchDeps> = {}) {
  const { gbpStore, replies, connection, gbp } = await connected();
  const tenants = vi.fn(async () => TENANTS);
  const store = vi.fn(() => gbpStore);
  const google = vi.fn(() => gbp);
  const deps: ReviewDraftBatchDeps = { store, replies: () => replies, tenants, gbp: google, now: () => NOW, ...over };
  return { deps, gbpStore, replies, connection, gbp, tenants, store, google };
}

describe("runReviewDraftBatch", () => {
  it("every switch stays off in code", () => {
    expect(GBP_ENABLED).toBe(false);
    expect(REVIEW_REPLIES_LIVE).toBe(false);
    expect(SMS_TEXT_BACK_LIVE).toBe(false);
    expect(GROWTH_SMS_ALERTS_LIVE).toBe(false);
  });

  it("with GBP_ENABLED off, answers off before listing a tenant, reading a store or building Google", async () => {
    const { deps, tenants, store, google, replies } = await fakes();
    expect(await runReviewDraftBatch(deps)).toEqual({ status: "off" });
    expect(tenants).not.toHaveBeenCalled();
    expect(store).not.toHaveBeenCalled();
    expect(google).not.toHaveBeenCalled();
    expect(await replies.list(SLUG)).toEqual([]);
  });

  it("the production deps answer off too", async () => {
    expect(await runReviewDraftBatch(defaultReviewDraftBatchDeps())).toEqual({ status: "off" });
  });

  it("flag on with no store answers no_store and lists nothing", async () => {
    const { deps, tenants } = await fakes({ enabled: true, store: () => null });
    expect(await runReviewDraftBatch(deps)).toEqual({ status: "no_store" });
    expect(tenants).not.toHaveBeenCalled();
  });

  it("GBP on in a test, drafting off: syncs each connection, drafts nothing", async () => {
    const { deps, replies } = await fakes({ enabled: true });
    expect(await runReviewDraftBatch(deps)).toEqual({ status: "ran", connections: 1, synced: 1, drafted: 0, refused: 1, failed: 0, deferred: 0 });
    expect(await replies.list(SLUG)).toEqual([]);
  });

  it("both on in a test: template drafts for each fake connection, nothing written to Google", async () => {
    const { deps, replies, gbpStore, connection, gbp } = await fakes({ enabled: true, draftsEnabled: true });
    const writesBefore = gbp.writes.length;
    const out = await runReviewDraftBatch(deps);
    const open = (await gbpStore.reviews(connection.id)).filter((r) => !r.ownerReply?.trim());
    expect(out).toEqual({ status: "ran", connections: 1, synced: 1, drafted: open.length, refused: 0, failed: 0, deferred: 0 });
    expect(open.length).toBeGreaterThan(0);
    const stored = await replies.list(SLUG);
    expect(stored.every((r) => r.source === "template" && r.publishedAt === null)).toBe(true);
    expect(gbp.writes.length).toBe(writesBefore);
  });

  it("starts no connection after the time budget and counts it as deferred", async () => {
    let calls = 0;
    // The first reading starts the run; every later one is past the budget.
    const clock = () => (calls++ === 0 ? 0 : REVIEW_BATCH_BUDGET_MS);
    const { deps, replies, google } = await fakes({ enabled: true, draftsEnabled: true, clock });
    expect(await runReviewDraftBatch(deps)).toEqual({ status: "ran", connections: 1, synced: 0, drafted: 0, refused: 0, failed: 0, deferred: 1 });
    expect(google).not.toHaveBeenCalled();
    expect(await replies.list(SLUG)).toEqual([]);
  });

  it("skips revoked connections and builds no Google adapter for them", async () => {
    const { deps, gbpStore, connection, google } = await fakes({ enabled: true, draftsEnabled: true });
    await gbpStore.revokeConnection(connection.id, NOW);
    expect(await runReviewDraftBatch(deps)).toEqual({ status: "ran", connections: 0, synced: 0, drafted: 0, refused: 0, failed: 0, deferred: 0 });
    expect(google).not.toHaveBeenCalled();
  });

  it("a thrown connection counts as failed and the batch carries on", async () => {
    const { deps } = await fakes({ enabled: true, gbp: () => { throw new Error("no manager credential"); } });
    expect(await runReviewDraftBatch(deps)).toEqual({ status: "ran", connections: 1, synced: 0, drafted: 0, refused: 0, failed: 1, deferred: 0 });
  });

  it("the batch source has no email sender, model drafter or SMS path", () => {
    const text = readFileSync(join(process.cwd(), "src/app/_lib/review-replies/batch.ts"), "utf8");
    const code = text.split("\n").filter((l) => !/^\s*(\*|\/\/|\/\*\*)/.test(l)).join("\n");
    expect(code).not.toMatch(/\bemail\s*:|drafter\s*:|twilio|sendSms|sendReplyDigest|anthropic|openai/i);
  });
});

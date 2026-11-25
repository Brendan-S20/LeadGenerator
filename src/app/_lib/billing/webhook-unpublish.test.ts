import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BillingEvent } from "@/lib/providers/billing";
import { filesPublishStore, type PublishStore } from "@/app/_lib/publish/store";
import { isLiveForOwner, unpublishTenant } from "@/app/_lib/publish/publish";
import { emptySubscription, overwriteSubscription, type StoreRoot } from "./store";
import { handleBillingEvent } from "./webhook";

/** ADR-0034: the cancel event takes a published site off its public address, after the cancel is saved. */

const SLUG = "acme-hvac";
let dir: string;
let root: StoreRoot;
let store: PublishStore;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "northlight-webhook-unpublish-"));
  root = { subscriptionsRoot: join(dir, "subscriptions") };
  store = filesPublishStore({ publishRoot: join(dir, "publish") });
  await overwriteSubscription({ ...emptySubscription(SLUG), state: "active", live: true, tier: "growth", activeSessionId: "cs_live_1" }, root);
  await store.setState(SLUG, { status: "live", publishedAt: "2026-10-17T21:00:00.000Z" });
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

const unpublish: typeof unpublishTenant = (slug, cause, actor) => unpublishTenant(slug, cause, actor, { store });

const event = (type: BillingEvent["type"], extra: Record<string, unknown> = {}): BillingEvent =>
  ({ type, sessionId: "cs_live_1", tenantSlug: SLUG, tier: "growth", occurredAt: new Date("2026-10-18T12:00:00.000Z"), test: false, ...extra }) as BillingEvent;

describe("handleBillingEvent and publishing", () => {
  it("subscription.canceled moves a live tenant to offboarding and records it as billing", async () => {
    const result = await handleBillingEvent(event("subscription.canceled"), root, { unpublish });
    expect(result.record.state).toBe("canceled");
    expect((await store.state(SLUG)).status).toBe("offboarding");
    expect(await store.latestEvent(SLUG)).toMatchObject({ action: "unpublish", result: "canceled", actor: "billing" });
  });

  it("a replayed cancel is a no-op and unpublishes nothing twice", async () => {
    await handleBillingEvent(event("subscription.canceled", { providerEventId: "evt_1" }), root, { unpublish });
    const seen: string[] = [];
    const again = await handleBillingEvent(event("subscription.canceled", { providerEventId: "evt_1" }), root, {
      unpublish: async (...args) => (seen.push(args.join(":")), "not_live"),
    });
    expect(again.applied).toBe(false);
    expect(seen).toEqual([]);
  });

  it("a failed payment leaves the tenant live and served while Stripe retries (issue #52, 0035)", async () => {
    const failed = await handleBillingEvent(event("payment.failed"), root, { unpublish });
    expect(failed.record.state).toBe("past_due");
    expect((await store.state(SLUG)).status).toBe("live");
    expect(isLiveForOwner(await store.state(SLUG), failed.record)).toBe(true);
    expect(await store.latestEvent(SLUG)).toBeNull();
  });

  it("a recovered payment moves past due back to active with no change to the site", async () => {
    await handleBillingEvent(event("payment.failed"), root, { unpublish });
    const before = await store.state(SLUG);
    const paid = {
      type: "invoice.paid",
      sessionId: "cs_live_1",
      tenantSlug: SLUG,
      invoiceId: "in_1recovered",
      amountPaidCents: 29900,
      currency: "usd",
      tier: "growth",
      billingReason: "subscription_cycle",
      occurredAt: new Date("2026-10-20T12:00:00.000Z"),
      test: false,
    } as BillingEvent;
    const recovered = await handleBillingEvent(paid, root, { unpublish });
    expect(recovered.record.state).toBe("active");
    expect(await store.state(SLUG)).toEqual(before);
    expect(await store.latestEvent(SLUG)).toBeNull();
  });

  it("the site comes down only when the subscription cancels after the last retry", async () => {
    await handleBillingEvent(event("payment.failed"), root, { unpublish });
    await handleBillingEvent(event("subscription.canceled"), root, { unpublish });
    expect((await store.state(SLUG)).status).toBe("offboarding");
    expect(isLiveForOwner(await store.state(SLUG), { state: "canceled" })).toBe(false);
  });

  it("a failed unpublish never fails the billing event", async () => {
    const result = await handleBillingEvent(event("subscription.canceled"), root, { unpublish: async () => "failed" });
    expect(result.applied).toBe(true);
    expect(result.record.state).toBe("canceled");
  });
});

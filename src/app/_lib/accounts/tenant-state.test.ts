import { beforeEach, describe, expect, it } from "vitest";
import { BillingError, fakeBillingProvider, subscriptionLifecycleFromEnv, type FakeBillingProvider } from "@/lib/providers/billing";
import { emptySubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { PAUSE_UNKNOWN, pauseOf, type PauseDeps } from "./tenant-state";

/**
 * `pauseOf` reads the pause from the billing provider (`subscriptions.inspect`),
 * the record the console's pause is made on (INV-28 L4: the account page shows
 * the approved paused line). A failed read answers "unknown", never a guess in
 * either direction.
 */

const SLUG = "vandenberg-roofing";
const T0 = new Date("2026-09-27T15:00:00.000Z");

let billing: FakeBillingProvider;
let record: SubscriptionRecord;

function deps(over: Partial<PauseDeps> = {}): PauseDeps {
  return {
    env: { DATA_BACKEND: "files" },
    loadRecord: async () => record,
    controls: () => billing.subscriptions,
    ...over,
  };
}

beforeEach(async () => {
  billing = fakeBillingProvider({ now: () => T0, logger: () => undefined });
  billing.onEvent(() => undefined);
  const { sessionId } = await billing.createCheckoutSession({ tenantSlug: SLUG, tier: "growth" });
  await billing.completeCheckout(sessionId);
  record = { ...emptySubscription(SLUG), state: "active", activeSessionId: sessionId };
});

describe("pauseOf", () => {
  it("not paused at the provider: null, so the page shows the ordinary line", async () => {
    expect(await pauseOf(SLUG, deps())).toBeNull();
  });

  it("paused until resumed, and paused to a date: the fact, with the provider's resume date", async () => {
    const sessionId = record.activeSessionId as string;
    await billing.subscriptions.pause({ sessionId, resumesAt: null });
    expect(await pauseOf(SLUG, deps())).toEqual({ paused: true, resumesAt: null });
    const on = new Date("2026-10-15T17:00:00.000Z");
    await billing.subscriptions.pause({ sessionId, resumesAt: on });
    expect(await pauseOf(SLUG, deps())).toEqual({ paused: true, resumesAt: on });
  });

  it("a failed read is unknown, never null (which would show the active line) and never a pause", async () => {
    const broken = { inspect: async () => Promise.reject(new BillingError("upstream", "invoice list failed")) };
    expect(await pauseOf(SLUG, deps({ controls: () => broken }))).toBe(PAUSE_UNKNOWN);
    expect(await pauseOf(SLUG, deps({ loadRecord: async () => Promise.reject(new Error("store down")) }))).toBe(PAUSE_UNKNOWN);
  });

  it("no session to read is unknown", async () => {
    record = { ...record, activeSessionId: null };
    expect(await pauseOf(SLUG, deps())).toBe(PAUSE_UNKNOWN);
  });

  it("under the database with no Stripe key the real selection refuses the read, so the answer is unknown", async () => {
    const env = { DATA_BACKEND: "postgres" };
    const controls = (e: Readonly<Record<string, string | undefined>>) => subscriptionLifecycleFromEnv(e, () => billing.subscriptions);
    expect(await pauseOf(SLUG, deps({ env, controls }))).toBe(PAUSE_UNKNOWN);
  });
});

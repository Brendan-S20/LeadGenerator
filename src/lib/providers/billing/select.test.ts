import { describe, expect, it } from "vitest";
import { isBillingError } from "./errors";
import { fakeBillingProvider } from "./fake";
import { billingPortalFromEnv, checkoutFakeAllowed, checkoutUsesStripe, sessionOpenedByFake, subscriptionLifecycleFromEnv } from "./select";

describe("checkoutUsesStripe (ADR-0031)", () => {
  it("Stripe only on the database backend with a Stripe key, test or live (the adapter's gate then decides)", () => {
    expect(checkoutUsesStripe({ DATA_BACKEND: "postgres", STRIPE_SECRET_KEY: "sk_test_abc123" })).toBe(true);
    expect(checkoutUsesStripe({ DATA_BACKEND: " postgres ", STRIPE_SECRET_KEY: "rk_test_abc123" })).toBe(true);
    // A live key never falls back to the fake: Stripe refuses it live_disabled.
    expect(checkoutUsesStripe({ DATA_BACKEND: "postgres", STRIPE_SECRET_KEY: "sk_live_abc123" })).toBe(true);
  });

  it("files mode keeps the fake even with a key; no usable key keeps the fake", () => {
    expect(checkoutUsesStripe({ DATA_BACKEND: "files", STRIPE_SECRET_KEY: "sk_test_abc123" })).toBe(false);
    expect(checkoutUsesStripe({ STRIPE_SECRET_KEY: "sk_test_abc123" })).toBe(false);
    expect(checkoutUsesStripe({ DATA_BACKEND: "postgres" })).toBe(false);
    expect(checkoutUsesStripe({ DATA_BACKEND: "postgres", STRIPE_SECRET_KEY: "pk_test_abc123" })).toBe(false);
  });
});

describe("checkoutFakeAllowed (issue #32)", () => {
  it("local development and the test suite only", () => {
    expect(checkoutFakeAllowed({})).toBe(true);
    expect(checkoutFakeAllowed({ DATA_BACKEND: "files", NODE_ENV: "development" })).toBe(true);
    expect(checkoutFakeAllowed({ DATA_BACKEND: "files", NODE_ENV: "test" })).toBe(true);
    // Empty reads as unset, as the screenshot runs pass it.
    expect(checkoutFakeAllowed({ DATA_BACKEND: "files", VERCEL: "", VERCEL_ENV: " " })).toBe(true);
  });

  it("false on the database backend, on Vercel, and under NODE_ENV=production", () => {
    expect(checkoutFakeAllowed({ DATA_BACKEND: "postgres" })).toBe(false);
    expect(checkoutFakeAllowed({ DATA_BACKEND: " postgres ", NODE_ENV: "test" })).toBe(false);
    expect(checkoutFakeAllowed({ DATA_BACKEND: "files", VERCEL: "1" })).toBe(false);
    expect(checkoutFakeAllowed({ VERCEL_ENV: "preview" })).toBe(false);
    expect(checkoutFakeAllowed({ VERCEL_ENV: "production" })).toBe(false);
    expect(checkoutFakeAllowed({ DATA_BACKEND: "files", NODE_ENV: "production" })).toBe(false);
  });
});

describe("sessionOpenedByFake", () => {
  it("only the fake's own prefix", () => {
    expect(sessionOpenedByFake("cs_test_fake_abc")).toBe(true);
    expect(sessionOpenedByFake("cs_test_a1B2c3")).toBe(false);
    expect(sessionOpenedByFake("cs_live_a1B2c3")).toBe(false);
  });
});

describe("subscriptionLifecycleFromEnv", () => {
  const fake = fakeBillingProvider({ logger: () => {} });
  const devFallback = () => fake.subscriptions;
  const noFetch = (() => {
    throw new Error("no request may be made");
  }) as unknown as typeof fetch;

  it("files-mode dev with no key gets the fake it was handed", () => {
    expect(subscriptionLifecycleFromEnv({}, devFallback)).toBe(fake.subscriptions);
    expect(subscriptionLifecycleFromEnv({ DATA_BACKEND: "files" }, devFallback)).toBe(fake.subscriptions);
  });

  it("postgres mode with no key never gets the fake: every call refuses not_configured, with no request", async () => {
    const lifecycle = subscriptionLifecycleFromEnv({ DATA_BACKEND: "postgres" }, devFallback, { fetchImpl: noFetch });
    expect(lifecycle).not.toBe(fake.subscriptions);
    for (const call of [
      () => lifecycle.cancel({ sessionId: "cs_test_abc", timing: "immediately" }),
      () => lifecycle.pause({ sessionId: "cs_test_abc", resumesAt: null }),
      () => lifecycle.resume({ sessionId: "cs_test_abc" }),
    ]) {
      await expect(call()).rejects.toSatisfy((e: unknown) => isBillingError(e) && e.kind === "not_configured");
    }
  });

  it("files mode on Vercel or under NODE_ENV=production never gets the fake either (issue #32)", async () => {
    for (const env of [{ DATA_BACKEND: "files", VERCEL: "1" }, { VERCEL_ENV: "preview" }, { DATA_BACKEND: "files", NODE_ENV: "production" }]) {
      const lifecycle = subscriptionLifecycleFromEnv(env, devFallback, { fetchImpl: noFetch });
      expect(lifecycle).not.toBe(fake.subscriptions);
      await expect(lifecycle.cancel({ sessionId: "cs_test_abc", timing: "immediately" })).rejects.toSatisfy((e: unknown) => isBillingError(e) && e.kind === "not_configured");
      expect(billingPortalFromEnv(env, devFallback, { fetchImpl: noFetch })).not.toBe(fake.subscriptions);
    }
  });

  it("any key selects Stripe, whose gate then refuses a live key without BILLING_LIVE_ENABLED", async () => {
    const lifecycle = subscriptionLifecycleFromEnv({ STRIPE_SECRET_KEY: "sk_live_abc123" }, devFallback, { fetchImpl: noFetch });
    expect(lifecycle).not.toBe(fake.subscriptions);
    await expect(lifecycle.resume({ sessionId: "cs_test_abc" })).rejects.toSatisfy((e: unknown) => isBillingError(e) && e.kind === "live_disabled");
  });
});

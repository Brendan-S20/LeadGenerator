import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setProviders, providers, type Providers } from "@/lib/providers";
import { ensureBillingAndEmailProviders, ensureBillingProvider, resetBillingBootstrapForTests } from "./bootstrap";

function baseProviders(overrides: Partial<Providers> = {}): Providers {
  return {
    models: null as never,
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
    ...overrides,
  };
}

beforeEach(() => {
  resetBillingBootstrapForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ensureBillingAndEmailProviders", () => {
  // Runs first, deliberately: it is the only case in this file that depends
  // on the module-level provider registry starting unconfigured, and that
  // registry is a singleton for the life of this test file (Vitest isolates
  // module state per file, not per test). Every later test in this file
  // leaves the registry configured, so this ordering is load bearing.
  it("establishes a baseline and fills in billing when nothing is configured yet", () => {
    ensureBillingAndEmailProviders();
    const p = providers();
    expect(p.billing).toBeDefined();
    expect(p.models).toBeDefined();
  });

  it("fills in billing, and never the email slot, when the registry lacks them (security review M2)", () => {
    setProviders(baseProviders());
    ensureBillingProvider();
    const p = providers();
    expect(p.billing).toBeDefined();
    // An outbox fake here resolved a customer's sign-in link like a delivered
    // one on a real deployment. Customer mail reads customerEmailSender.
    expect(p.email).toBeNull();
    ensureBillingAndEmailProviders();
    expect(providers().email).toBeNull();
  });

  it("does not replace an already-configured billing or email provider", () => {
    const sentinelBilling = { createCheckoutSession: vi.fn(), onEvent: vi.fn() };
    const sentinelEmail = { kind: "transactional" as const, send: vi.fn() };
    setProviders(baseProviders({ billing: sentinelBilling, email: sentinelEmail }));

    ensureBillingAndEmailProviders();

    const p = providers();
    expect(p.billing).toBe(sentinelBilling);
    expect(p.email).toBe(sentinelEmail);
  });

  it("registers the webhook handler exactly once across repeated calls", () => {
    const onEvent = vi.fn();
    setProviders(baseProviders({ billing: { createCheckoutSession: vi.fn(), onEvent } }));

    ensureBillingAndEmailProviders();
    ensureBillingAndEmailProviders();
    ensureBillingAndEmailProviders();

    expect(onEvent).toHaveBeenCalledTimes(1);
  });

  it("is idempotent, no throw across repeated calls once something is configured", () => {
    setProviders(baseProviders());
    expect(() => {
      ensureBillingAndEmailProviders();
      ensureBillingAndEmailProviders();
    }).not.toThrow();
    expect(providers().billing).toBeDefined();
  });
});

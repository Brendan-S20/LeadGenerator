import { describe, expect, it } from "vitest";
import { isBillingError } from "./errors";
import { billingGateOf, gatedSecretKey, liveBillingEnabled } from "./lifecycle";

describe("the live-money gate", () => {
  it("reads unconfigured, test, live_disabled and live from the key and BILLING_LIVE_ENABLED", () => {
    expect(billingGateOf({})).toBe("unconfigured");
    expect(billingGateOf({ STRIPE_SECRET_KEY: "" })).toBe("unconfigured");
    expect(billingGateOf({ STRIPE_SECRET_KEY: "pk_live_abc" })).toBe("unconfigured");
    expect(billingGateOf({ STRIPE_SECRET_KEY: "sk_test_abc" })).toBe("test");
    expect(billingGateOf({ STRIPE_SECRET_KEY: "rk_test_abc", BILLING_LIVE_ENABLED: "true" })).toBe("test");
    expect(billingGateOf({ STRIPE_SECRET_KEY: "sk_live_abc" })).toBe("live_disabled");
    expect(billingGateOf({ STRIPE_SECRET_KEY: "sk_live_abc", BILLING_LIVE_ENABLED: "True" })).toBe("live_disabled");
    expect(billingGateOf({ STRIPE_SECRET_KEY: "sk_live_abc", BILLING_LIVE_ENABLED: "true" })).toBe("live");
    expect(billingGateOf({ STRIPE_SECRET_KEY: " rk_live_abc ", BILLING_LIVE_ENABLED: " true" })).toBe("live");
  });

  it("only the exact word true turns live billing on", () => {
    for (const value of [undefined, "", "1", "yes", "TRUE", "on", "truee"]) expect(liveBillingEnabled({ BILLING_LIVE_ENABLED: value }), String(value)).toBe(false);
    expect(liveBillingEnabled({ BILLING_LIVE_ENABLED: "true" })).toBe(true);
  });

  it("gatedSecretKey refuses by kind and never puts the key in the message", () => {
    const refuse = (env: Record<string, string>) => {
      try {
        gatedSecretKey(env);
      } catch (error) {
        expect(isBillingError(error)).toBe(true);
        return error as { kind: string; message: string };
      }
      throw new Error("expected a refusal");
    };
    expect(refuse({}).kind).toBe("not_configured");
    const bad = refuse({ STRIPE_SECRET_KEY: "pk_test_secretish999" });
    expect(bad.kind).toBe("not_configured");
    expect(bad.message).not.toContain("secretish999");
    const live = refuse({ STRIPE_SECRET_KEY: "sk_live_realmoney777" });
    expect(live.kind).toBe("live_disabled");
    expect(live.message).not.toContain("realmoney777");
    expect(gatedSecretKey({ STRIPE_SECRET_KEY: "sk_test_ok1" })).toEqual({ key: "sk_test_ok1", mode: "test" });
  });
});

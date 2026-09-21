import { describe, expect, it } from "vitest";
import { stripeBillingProvider } from "./stripe";
import { isBillingError } from "./errors";

describe("stripeBillingProvider", () => {
  it("is an unimplemented stub: every method throws not_configured, never makes a network call", async () => {
    const stripe = stripeBillingProvider();
    await expect(stripe.createCheckoutSession({ tenantSlug: "x", tier: "growth" })).rejects.toSatisfy(
      (err: unknown) => isBillingError(err) && err.kind === "not_configured",
    );
    expect(() => stripe.onEvent(() => {})).toThrow();
  });
});

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SUBSCRIPTION_STATES, type SubscriptionState } from "@/app/_lib/billing/state";
import { emptySubscription, overwriteSubscription, type StoreRoot } from "@/app/_lib/billing/store";
import { ensureTenant, useStoreBackend } from "@/app/_lib/testing/store-backend";
import { TENANT_STATUSES, type TenantStatus } from "@/lib/providers/db/types";
import { customerStage, customerStatusOf, isCustomer } from "./status";

// ADR-0014 condition 1: the accessor carrying the status-aware predicate. The
// database half (0019's is_customer and customer_tenants) is proved against
// this truth table in purge.pg.test.ts.

describe("isCustomer, the one customer predicate", () => {
  it("a preview tenant with no subscription is never a customer", () => {
    expect(isCustomer("preview", "none")).toBe(false);
    expect(isCustomer(null, "none")).toBe(false);
    expect(customerStage("preview", "none")).toBe("prospect");
  });

  it("a claimed, subscribed or canceled tenant is a customer even while its status still reads preview", () => {
    // Claim records itself on the subscription, not on tenants.status, so
    // this is exactly the paying tenant a status-only predicate would miss.
    for (const state of ["claimed", "active", "past_due", "canceled"] as const) {
      expect(isCustomer("preview", state), state).toBe(true);
    }
    expect(customerStage("preview", "claimed")).toBe("claimed");
    expect(customerStage("preview", "active")).toBe("subscribed");
    expect(customerStage("preview", "past_due")).toBe("subscribed");
    expect(customerStage("preview", "canceled")).toBe("canceled");
  });

  it("every status past preview is a customer, subscription or not", () => {
    for (const status of TENANT_STATUSES.filter((s) => s !== "preview")) {
      expect(isCustomer(status, "none"), status).toBe(true);
      expect(customerStage(status, "none")).toBe("lifecycle");
    }
  });

  it("the full table: customer exactly when status is not preview or state is not none", () => {
    for (const status of TENANT_STATUSES as readonly TenantStatus[]) {
      for (const state of SUBSCRIPTION_STATES as readonly SubscriptionState[]) {
        expect(isCustomer(status, state), `${status}/${state}`).toBe(status !== "preview" || state !== "none");
      }
    }
  });
});

describe("customerStatusOf, the tenant-keyed read", () => {
  useStoreBackend();
  let dir: string;
  let root: StoreRoot;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "nl-status-"));
    root = { subscriptionsRoot: join(dir, "subscriptions") };
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("excludes a preview row: a prospect with no subscription record is not a customer", async () => {
    await ensureTenant("plain-prospect");
    const status = await customerStatusOf("plain-prospect", root);
    expect(status.isCustomer).toBe(false);
    expect(status.stage).toBe("prospect");
    expect(status.subscriptionState).toBe("none");
  });

  it("includes a claimed tenant", async () => {
    await ensureTenant("claimed-co");
    await overwriteSubscription(
      { ...emptySubscription("claimed-co"), state: "claimed", ownerEmail: "o@example.com", accountId: null, claimedAt: "2026-09-28T00:00:00.000Z" },
      root,
    );
    const status = await customerStatusOf("claimed-co", root);
    expect(status.isCustomer).toBe(true);
    expect(status.stage).toBe("claimed");
  });
});

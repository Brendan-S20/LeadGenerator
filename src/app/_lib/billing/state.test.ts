import { describe, expect, it } from "vitest";
import { assertTransition, canTransition, IllegalTransitionError, SUBSCRIPTION_STATES, type SubscriptionState } from "./state";

describe("subscription state machine", () => {
  it("allows exactly the documented edges", () => {
    const legal: Array<[SubscriptionState, SubscriptionState]> = [
      ["none", "claimed"],
      ["claimed", "active"],
      ["active", "past_due"],
      ["active", "canceled"],
      ["past_due", "active"],
      ["past_due", "canceled"],
      ["canceled", "active"],
    ];
    for (const [from, to] of legal) {
      expect(canTransition(from, to), `${from} -> ${to} should be legal`).toBe(true);
    }
  });

  it("refuses every edge not on the list", () => {
    const illegal: Array<[SubscriptionState, SubscriptionState]> = [
      ["none", "active"],
      ["none", "past_due"],
      ["none", "canceled"],
      ["claimed", "past_due"],
      ["claimed", "canceled"],
      ["claimed", "claimed"],
      ["claimed", "none"],
      ["active", "claimed"],
      ["active", "none"],
      ["active", "active"],
      ["past_due", "claimed"],
      ["past_due", "none"],
      ["past_due", "past_due"],
      ["canceled", "claimed"],
      ["canceled", "none"],
      ["canceled", "past_due"],
      ["canceled", "canceled"],
      ["none", "none"],
    ];
    for (const [from, to] of illegal) {
      expect(canTransition(from, to), `${from} -> ${to} should be illegal`).toBe(false);
    }
  });

  it("assertTransition throws IllegalTransitionError, naming both states, on an illegal edge", () => {
    expect(() => assertTransition("none", "active")).toThrow(IllegalTransitionError);
    try {
      assertTransition("none", "active");
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(IllegalTransitionError);
      expect((err as IllegalTransitionError).from).toBe("none");
      expect((err as IllegalTransitionError).to).toBe("active");
    }
  });

  it("assertTransition is silent on a legal edge", () => {
    expect(() => assertTransition("claimed", "active")).not.toThrow();
  });

  it("every state in SUBSCRIPTION_STATES has a row, even one with no outgoing edges is representable", () => {
    for (const state of SUBSCRIPTION_STATES) {
      expect(() => canTransition(state, state)).not.toThrow();
    }
  });
});

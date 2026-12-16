import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CHECKOUT_UNCONFIRMED, shownError } from "./nothing-charged";
import { errorMessage } from "./view";

/** Issue #799: "Nothing was charged" shows only when a read made now finds no payment. The reader is a stub. */

const SLUG = "alpha-roofing";
const CODE = "checkout_unavailable";
const ENV = { DATA_BACKEND: "postgres", STRIPE_SECRET_KEY: "sk_test_51FAKEkeyForTestsOnly0123456789" };
const claimed = { state: "claimed", activeSessionId: null } as const;

function reader(answer: boolean | Error) {
  const asked: Array<[string, string | null]> = [];
  return {
    asked,
    async hasCompletedCheckout(slug: string, except: string | null): Promise<boolean> {
      asked.push([slug, except]);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
}

describe("shownError", () => {
  it("keeps the code when Stripe has no completed checkout for this tenant", async () => {
    const r = reader(false);
    expect(await shownError(CODE, SLUG, claimed, { env: ENV, reader: r })).toBe(CODE);
    expect(r.asked).toEqual([[SLUG, null]]);
  });

  it("a payment found, or a read that fails, gets the generic line", async () => {
    for (const r of [reader(true), reader(new Error("read failed"))]) {
      const code = await shownError(CODE, SLUG, claimed, { env: ENV, reader: r });
      expect(code).toBe(CHECKOUT_UNCONFIRMED);
      const html = renderToStaticMarkup(errorMessage(code));
      expect(html).toContain("Something went wrong.");
      expect(html).not.toContain("charged");
    }
  });

  it("leaves out only a canceled plan's own session, never a claimed record's", async () => {
    const r = reader(false);
    await shownError(CODE, SLUG, { state: "canceled", activeSessionId: "cs_test_oldPlan" }, { env: ENV, reader: r });
    await shownError(CODE, SLUG, { state: "claimed", activeSessionId: "cs_test_x" }, { env: ENV, reader: r });
    expect(r.asked).toEqual([[SLUG, "cs_test_oldPlan"], [SLUG, null]]);
  });

  it("generic with no read when signed out, once the plan is active or past due, or off Stripe", async () => {
    const r = reader(false);
    expect(await shownError(CODE, null, null, { env: ENV, reader: r })).toBe(CHECKOUT_UNCONFIRMED);
    for (const state of ["active", "past_due"] as const) {
      expect(await shownError(CODE, SLUG, { state, activeSessionId: "cs_test_x" }, { env: ENV, reader: r })).toBe(CHECKOUT_UNCONFIRMED);
    }
    expect(await shownError(CODE, SLUG, claimed, { env: {}, reader: r })).toBe(CHECKOUT_UNCONFIRMED);
    expect(r.asked).toEqual([]);
  });

  it("every other code passes unchanged with no read", async () => {
    const r = reader(true);
    for (const code of [undefined, "expired", "checkout_open", "portal_unavailable", "totally_unknown"]) {
      expect(await shownError(code, SLUG, claimed, { env: ENV, reader: r })).toBe(code);
    }
    expect(r.asked).toEqual([]);
  });
});

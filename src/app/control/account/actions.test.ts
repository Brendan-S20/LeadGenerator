import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PortalSessionArgs } from "@/lib/providers/billing";

/**
 * `updateCardAction`, the server action behind "Update your card", under the
 * queen's binding condition 1: the portal session id comes from the
 * signed-in account's own subscription record, never from the request. A
 * forged form field naming another customer's session is ignored.
 * Condition 2: a refusal (the live gate included) lands on the approved
 * failure line's error code, never a "card updated" message.
 */

const state = vi.hoisted(() => ({
  asked: [] as PortalSessionArgs[],
  refuse: null as Error | null,
  records: {} as Record<string, unknown>,
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "localhost:3000", "x-forwarded-proto": "http" }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("@/app/_lib/accounts/current-session", () => ({ currentSession: async () => ({ slug: "alpha-roofing", email: "owner@alpha.test" }) }));
vi.mock("@/app/_lib/billing/store", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/billing/store")>()),
  loadSubscription: async (slug: string) => state.records[slug],
}));
vi.mock("@/lib/providers/billing", async (orig) => ({
  ...(await orig<typeof import("@/lib/providers/billing")>()),
  billingPortalFromEnv: () => ({
    async portalSession(args: PortalSessionArgs) {
      state.asked.push(args);
      if (state.refuse) throw state.refuse;
      return { url: `/billing/fake-portal/${args.sessionId}`, test: true };
    },
  }),
}));

const { updateCardAction } = await import("./actions");
const { emptySubscription } = await import("@/app/_lib/billing/store");
const { BillingError } = await import("@/lib/providers/billing");

async function redirectOf(run: () => Promise<void>): Promise<string> {
  try {
    await run();
  } catch (err) {
    return (err as { to: string }).to;
  }
  throw new Error("the action did not redirect");
}

beforeEach(() => {
  state.asked = [];
  state.refuse = null;
  state.records = {
    "alpha-roofing": { ...emptySubscription("alpha-roofing"), state: "past_due", activeSessionId: "cs_test_fake_alpha", live: false },
    "beta-plumbing": { ...emptySubscription("beta-plumbing"), state: "past_due", activeSessionId: "cs_test_fake_beta", live: false },
  };
});

describe("updateCardAction", () => {
  it("a tampered request naming another customer's session is ignored: the portal opens for the signed-in account's own record", async () => {
    const forged = new FormData();
    forged.set("sessionId", "cs_test_fake_beta");
    forged.set("slug", "beta-plumbing");
    const to = await redirectOf(async () => await updateCardAction(forged));
    expect(state.asked).toEqual([{ sessionId: "cs_test_fake_alpha", returnUrl: "http://localhost:3000/account" }]);
    expect(to).toBe("/billing/fake-portal/cs_test_fake_alpha");
    expect(to).not.toContain("beta");
  });

  it("a refusal, the live gate included, lands on the approved failure line's code and nothing else", async () => {
    state.refuse = new BillingError("live_disabled", "live billing is off");
    expect(await redirectOf(async () => await updateCardAction(new FormData()))).toBe("/account?error=portal_unavailable");
  });
});

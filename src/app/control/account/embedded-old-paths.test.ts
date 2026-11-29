import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * ADR-0067, Sentry FAIL on 0da93b5: with the embedded gate open, none of the
 * old plan change and hosted checkout paths (which name the card processor or
 * lead to its hosted page) can be reached. The old confirm page, the old
 * change action, an open checkout summary and its Continue each go to
 * /account/billing before any record, provider or checkout context is read.
 * Gate closed, each path runs as before.
 */

const state = vi.hoisted(() => ({ open: true }));
const reads = vi.hoisted(() => ({ loadSubscription: vi.fn(), fileContext: vi.fn(() => null), stripeContext: vi.fn(async () => null) }));

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
  notFound: () => {
    throw Object.assign(new Error("NEXT_NOT_FOUND"), { to: "404" });
  },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/app/_lib/accounts/current-session", () => ({ currentSession: async () => ({ slug: "brendan-test-roofing", accountId: "acct_t", email: "o@example.com" }) }));
vi.mock("@/app/_lib/billing/embedded/gate", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/billing/embedded/gate")>()),
  embeddedGate: () => (state.open ? { open: true, publishableKey: "pk_test_x" } : { open: false, why: "flag_off" }),
}));
vi.mock("@/app/_lib/billing/store", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/billing/store")>()),
  loadSubscription: async (slug: string) => {
    reads.loadSubscription(slug);
    throw Object.assign(new Error("STOP_AFTER_READ"), { to: "read" });
  },
}));
vi.mock("@/app/_lib/billing/checkout-context", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/billing/checkout-context")>()),
  checkoutContextForAccount: reads.fileContext,
  stripeCheckoutContextForAccount: reads.stripeContext,
}));

const { default: PlanChangePage } = await import("./plan/page");
const { changePlanAction } = await import("./actions");
const { renderCheckoutPage } = await import("../checkout/checkout-page");
const { continueToPaymentAction } = await import("../checkout/actions");

async function whereTo(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (err) {
    const to = (err as { to?: string }).to;
    if (typeof to === "string") return to;
    throw err;
  }
  return "rendered";
}

const form = () => {
  const f = new FormData();
  f.set("tier", "growth");
  f.set("prorationDate", new Date().toISOString());
  return f;
};
const noop = async () => undefined;

beforeEach(() => {
  reads.loadSubscription.mockClear();
  reads.fileContext.mockClear();
  reads.stripeContext.mockClear();
});

describe("gate open: the old paths go to /account/billing and read nothing", () => {
  beforeEach(() => {
    state.open = true;
  });

  it("/account/plan redirects before the record or the provider preview", async () => {
    expect(await whereTo(() => PlanChangePage({ searchParams: Promise.resolve({ tier: "growth" }) }))).toBe("/account/billing");
    expect(reads.loadSubscription).not.toHaveBeenCalled();
  });

  it("the old change action redirects before the record or the provider", async () => {
    expect(await whereTo(() => changePlanAction(form()))).toBe("/account/billing");
    expect(reads.loadSubscription).not.toHaveBeenCalled();
  });

  it("a checkout summary link opened earlier redirects before its context is read", async () => {
    expect(await whereTo(() => renderCheckoutPage({ sessionId: "cs_test_open1", q: {}, approve: noop, continueToPayment: noop }))).toBe("/account/billing");
    expect(reads.fileContext).not.toHaveBeenCalled();
    expect(reads.stripeContext).not.toHaveBeenCalled();
  });

  it("Continue on a summary left open never reaches the hosted page", async () => {
    expect(await whereTo(() => continueToPaymentAction("cs_test_open1"))).toBe("/account/billing");
    expect(reads.fileContext).not.toHaveBeenCalled();
    expect(reads.stripeContext).not.toHaveBeenCalled();
  });
});

describe("gate closed: the old paths run as before", () => {
  beforeEach(() => {
    state.open = false;
  });

  it("/account/plan reads the record", async () => {
    expect(await whereTo(() => PlanChangePage({ searchParams: Promise.resolve({ tier: "growth" }) }))).toBe("read");
    expect(reads.loadSubscription).toHaveBeenCalledWith("brendan-test-roofing");
  });

  it("the old change action reads the record", async () => {
    expect(await whereTo(() => changePlanAction(form()))).toBe("read");
    expect(reads.loadSubscription).toHaveBeenCalledWith("brendan-test-roofing");
  });

  it("a checkout summary reads its context (none here, so the same 404 as before)", async () => {
    expect(await whereTo(() => renderCheckoutPage({ sessionId: "cs_test_open1", q: {}, approve: noop, continueToPayment: noop }))).toBe("404");
    expect(reads.fileContext).toHaveBeenCalled();
  });

  it("Continue reads its context (none here, so the summary's error line as before)", async () => {
    expect(await whereTo(() => continueToPaymentAction("cs_test_open1"))).toBe("/checkout/cs_test_open1?error=checkout_failed");
    expect(reads.fileContext).toHaveBeenCalled();
  });
});

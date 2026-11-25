import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Issue #32: billing fails closed. Where checkout has no Stripe
 * (`checkoutUsesStripe` false) and the fake is not allowed
 * (`checkoutFakeAllowed` false: DATA_BACKEND=postgres, VERCEL or VERCEL_ENV
 * set, or NODE_ENV=production), Choose Foundation redirects to
 * `checkout_not_open` before any provider is installed or called and before
 * anything is written. The subscription store and the checkout context store
 * are the real files stores in temp dirs; only the billing bootstrap and the
 * fake's constructor are spies, so a call to either shows up.
 */

const SLUG = "alpha-roofing";

const state = vi.hoisted(() => ({
  ensured: 0,
  fakeReads: 0,
  providerReads: 0,
  fakesBuilt: 0,
  created: [] as string[],
  canceled: [] as string[],
}));

// Issue #54's phone gate passes here; no-phone-refusal.test.ts covers the refusal.
vi.mock("@/app/_lib/accounts/phone-gate", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/accounts/phone-gate")>()),
  tenantHasPhone: async () => true,
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "localhost:3000", "x-forwarded-proto": "http" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("@/app/_lib/accounts/current-session", () => ({ currentSession: async () => ({ slug: SLUG, accountId: "acct_a", email: "owner@alpha.test" }) }));
vi.mock("@/app/_lib/billing/sale-hold", () => ({ saleHoldOf: async () => ({ held: false }) }));
vi.mock("@/app/_lib/accounts/fact-confirm", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/accounts/fact-confirm")>()),
  loadFactsGate: async () => ({ kind: "off" }),
}));
vi.mock("@/app/_lib/sites/store", () => ({ loadProspect: async () => null }));
vi.mock("@/app/_lib/billing/bootstrap", () => {
  const fake = {
    async createCheckoutSession(args: { tenantSlug: string }) {
      state.created.push(args.tenantSlug);
      return { sessionId: "cs_test_fake_new1", redirectPath: "/checkout/fake/cs_test_fake_new1", live: false };
    },
    async cancelSubscription(sessionId: string) {
      state.canceled.push(sessionId);
    },
    onEvent() {},
  };
  return {
    ensureBillingProvider: () => void state.ensured++,
    currentFakeBilling: () => {
      state.fakeReads++;
      return fake;
    },
    __fake: fake,
  };
});
vi.mock("@/lib/providers", async (orig) => {
  const bootstrap = (await import("@/app/_lib/billing/bootstrap")) as unknown as { __fake: unknown };
  return {
    ...(await orig<typeof import("@/lib/providers")>()),
    providers: () => {
      state.providerReads++;
      return { billing: bootstrap.__fake };
    },
  };
});
vi.mock("@/lib/providers/billing", async (orig) => {
  const real = await orig<typeof import("@/lib/providers/billing")>();
  return {
    ...real,
    fakeBillingProvider: (...args: Parameters<typeof real.fakeBillingProvider>) => {
      state.fakesBuilt++;
      return real.fakeBillingProvider(...args);
    },
  };
});

const { chooseTierAction, cancelAction } = await import("./actions");
const { emptySubscription, loadSubscription, overwriteSubscription } = await import("@/app/_lib/billing/store");

async function redirectOf(run: () => Promise<void>): Promise<string> {
  try {
    await run();
  } catch (err) {
    const to = (err as { to?: string }).to;
    if (to) return to;
    throw err;
  }
  throw new Error("the action did not redirect");
}

const foundation = () => {
  const form = new FormData();
  form.set("tier", "foundation");
  return form;
};

let subsDir: string;
let contextDir: string;

beforeEach(async () => {
  subsDir = mkdtempSync(join(tmpdir(), "customerready-not-open-subs-"));
  contextDir = mkdtempSync(join(tmpdir(), "customerready-not-open-ctx-"));
  vi.stubEnv("NORTHLIGHT_SUBSCRIPTIONS_DIR", subsDir);
  vi.stubEnv("NORTHLIGHT_CHECKOUT_CONTEXT_DIR", contextDir);
  vi.stubEnv("STRIPE_SECRET_KEY", "");
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubEnv("DATA_BACKEND", "files");
  vi.stubEnv("NODE_ENV", "test");
  await overwriteSubscription({ ...emptySubscription(SLUG), state: "claimed", ownerEmail: "owner@alpha.test", accountId: "acct_a", claimedAt: "2026-10-01T00:00:00.000Z" });
  Object.assign(state, { ensured: 0, fakeReads: 0, providerReads: 0, fakesBuilt: 0, created: [], canceled: [] });
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(subsDir, { recursive: true, force: true });
  rmSync(contextDir, { recursive: true, force: true });
});

const REFUSING_ENVS: ReadonlyArray<[string, Record<string, string>]> = [
  ["DATA_BACKEND=postgres, no Stripe key", { DATA_BACKEND: "postgres" }],
  ["VERCEL=1, files mode", { VERCEL: "1" }],
  ["VERCEL_ENV=preview, files mode", { VERCEL_ENV: "preview" }],
  ["NODE_ENV=production, files mode", { NODE_ENV: "production" }],
];

describe("chooseTierAction fails closed (issue #32)", () => {
  it.each(REFUSING_ENVS)("%s: checkout_not_open, no provider, nothing written, state unchanged", async (_name, env) => {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    const before = await loadSubscription(SLUG);

    expect(await redirectOf(() => chooseTierAction(foundation()))).toBe("/account?error=checkout_not_open");

    expect(state.ensured).toBe(0);
    expect(state.providerReads).toBe(0);
    expect(state.fakeReads).toBe(0);
    expect(state.fakesBuilt).toBe(0);
    expect(state.created).toEqual([]);
    expect(readdirSync(contextDir)).toEqual([]);
    expect(await loadSubscription(SLUG)).toEqual(before);
    expect((await loadSubscription(SLUG)).state).toBe("claimed");
  });

  it("local dev and tests still open the fake checkout and record its context", async () => {
    expect(await redirectOf(() => chooseTierAction(foundation()))).toBe("/checkout/fake/cs_test_fake_new1");
    expect(state.ensured).toBe(1);
    expect(state.created).toEqual([SLUG]);
    expect(existsSync(join(contextDir, "cs_test_fake_new1.json"))).toBe(true);
  });
});

describe("cancelAction on a fake session fails closed (issue #32)", () => {
  beforeEach(async () => {
    await overwriteSubscription({ ...emptySubscription(SLUG), state: "active", tier: "foundation", activeSessionId: "cs_test_fake_old1" });
  });

  it.each(REFUSING_ENVS)("%s: refused, the fake is never reached, the plan stays active", async (_name, env) => {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    expect(await redirectOf(() => cancelAction())).toBe("/account?error=cancel_failed");
    expect(state.fakeReads).toBe(0);
    expect(state.canceled).toEqual([]);
    expect((await loadSubscription(SLUG)).state).toBe("active");
  });
});

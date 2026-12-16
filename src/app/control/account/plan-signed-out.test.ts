import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Issue #821: signed out, /account/plan was a dead end that told the owner to
 * use a spent claim link. It goes to /account, where the sign-in form is, and
 * reads no record on the way. A signed-in owner gets the page as before.
 */

type Session = { slug: string; accountId: string; email: string };
const state = vi.hoisted(() => ({ session: null as Session | null, reads: [] as string[] }));

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/app/_lib/accounts/current-session", () => ({ currentSession: async () => state.session }));
vi.mock("@/app/_lib/billing/store", async (orig) => {
  const real = await orig<typeof import("@/app/_lib/billing/store")>();
  return {
    ...real,
    loadSubscription: async (slug: string) => {
      state.reads.push(slug);
      return real.emptySubscription(slug);
    },
  };
});

const { default: PlanChangePage } = await import("./plan/page");
const open = (q: { tier?: string; expired?: string }) => PlanChangePage({ searchParams: Promise.resolve(q) });

beforeEach(() => {
  state.session = null;
  state.reads = [];
});

describe("/account/plan signed out", () => {
  it.each([{ tier: "growth" }, { tier: "foundation", expired: "1" }, { tier: "nope" }, {}])("%o goes to the sign-in form and reads no record", async (q) => {
    await expect(open(q)).rejects.toMatchObject({ to: "/account" });
    expect(state.reads).toEqual([]);
  });

  it("signed in: no redirect, the owner's own record is read", async () => {
    state.session = { slug: "acme-roofing", accountId: "acct_a", email: "owner@acme.test" };
    await expect(open({ tier: "growth" })).resolves.toBeTruthy();
    expect(state.reads).toEqual(["acme-roofing"]);
  });
});

import { describe, expect, it } from "vitest";
import type { ConnectedAccountSnapshot, StripeConnectProvider } from "@/lib/providers/billing/stripe-connect";
import { memoryConnectStore } from "@/lib/providers/db/stripe-connect";
import { connectReturnUrls, createAccountKey, refreshOnReturn, startConnect } from "./connect";
import { opsConnectView, ownerConnectView } from "./views";

/**
 * Connect onboarding and the two views on a mocked adapter (issue #174). The
 * live "a test-mode business connects a Stripe test account and /account
 * shows charges enabled" needs a real Stripe test account and is Brendan's;
 * this is the same path with Stripe's answers mocked.
 */

const ORIGIN = "https://customerready.app";
const NOW = new Date("2026-11-10T20:00:00Z");

const snap = (accountId: string, over: Partial<ConnectedAccountSnapshot> = {}): ConnectedAccountSnapshot => ({
  accountId,
  chargesEnabled: false,
  payoutsEnabled: false,
  detailsSubmitted: false,
  disabledReason: null,
  livemode: false,
  ...over,
});

function fakeProvider(answers: { retrieve?: ConnectedAccountSnapshot } = {}) {
  const calls: string[] = [];
  let n = 0;
  const provider: StripeConnectProvider = {
    async createAccount({ tenantSlug, idempotencyKey }) {
      calls.push(`create ${tenantSlug} ${idempotencyKey}`);
      n += 1;
      return snap(`acct_1TEST${tenantSlug.replace(/-/g, "")}${n}`);
    },
    async createAccountLink({ accountId, returnUrl, refreshUrl }) {
      calls.push(`link ${accountId} ${returnUrl} ${refreshUrl}`);
      return { url: `https://connect.stripe.com/setup/s/${accountId}`, expiresAt: NOW };
    },
    async retrieveAccount(accountId) {
      calls.push(`retrieve ${accountId}`);
      return answers.retrieve ?? snap(accountId);
    },
  };
  return { provider, calls };
}

describe("startConnect", () => {
  it("flag off: refuses before reading the store or calling Stripe", async () => {
    const { provider, calls } = fakeProvider();
    const store = memoryConnectStore();
    expect(await startConnect("alpha-apparel", { store, provider, origin: ORIGIN, enabled: false })).toEqual({ ok: false, reason: "disabled" });
    expect(calls).toEqual([]);
    expect(await store.all()).toEqual([]);
  });

  it("makes one account for the tenant, stores it, and links to onboarding with return and refresh on the control domain", async () => {
    const { provider, calls } = fakeProvider();
    const store = memoryConnectStore();
    const out = await startConnect("alpha-apparel", { store, provider, origin: ORIGIN, enabled: true, now: () => NOW });
    expect(out).toEqual({ ok: true, url: "https://connect.stripe.com/setup/s/acct_1TESTalphaapparel1" });
    const urls = connectReturnUrls(ORIGIN);
    expect(urls.returnUrl).toBe("https://customerready.app/account?shop=returned#shop");
    expect(urls.refreshUrl).toBe("https://customerready.app/account?shop=expired#shop");
    expect(calls).toEqual([`create alpha-apparel ${createAccountKey("alpha-apparel", null)}`, `link acct_1TESTalphaapparel1 ${urls.returnUrl} ${urls.refreshUrl}`]);
    // A second press reuses the account: one more link, no second create.
    await startConnect("alpha-apparel", { store, provider, origin: ORIGIN, enabled: true });
    expect(calls.filter((c) => c.startsWith("create"))).toHaveLength(1);
  });

  it("after a disconnect, a new account with a new idempotency key", async () => {
    const { provider, calls } = fakeProvider();
    const store = memoryConnectStore();
    await startConnect("alpha-apparel", { store, provider, origin: ORIGIN, enabled: true, now: () => NOW });
    await store.applyDisconnect("evt_1bye", "acct_1TESTalphaapparel1", NOW);
    await startConnect("alpha-apparel", { store, provider, origin: ORIGIN, enabled: true, now: () => new Date(NOW.getTime() + 1000) });
    expect(calls.filter((c) => c.startsWith("create"))).toEqual([`create alpha-apparel cr-connect:alpha-apparel:first`, `create alpha-apparel cr-connect:alpha-apparel:acct_1TESTalphaapparel1`]);
    expect((await store.forTenant("alpha-apparel"))?.accountId).toBe("acct_1TESTalphaapparel2");
  });

  it("with charges enabled there is nothing to finish: no link", async () => {
    const { provider } = fakeProvider();
    const store = memoryConnectStore();
    await store.saveAccount("alpha-apparel", snap("acct_1A", { chargesEnabled: true }), NOW);
    expect(await startConnect("alpha-apparel", { store, provider, origin: ORIGIN, enabled: true })).toEqual({ ok: false, reason: "already_connected" });
  });
});

describe("the mocked live path: connect, return, and /account shows charges enabled", () => {
  it("the owner's return reads the account under Stripe-Account and the status becomes charges enabled", async () => {
    const { provider } = fakeProvider({ retrieve: snap("acct_1TESTalphaapparel1", { chargesEnabled: true, detailsSubmitted: true }) });
    const store = memoryConnectStore();
    await startConnect("alpha-apparel", { store, provider, origin: ORIGIN, enabled: true, now: () => NOW });
    expect(await ownerConnectView("alpha-apparel", { store, enabled: true })).toEqual({ kind: "ready", status: "onboarding_incomplete", needsInfo: false });
    expect(await refreshOnReturn("alpha-apparel", { store, provider, enabled: true, now: () => new Date(NOW.getTime() + 60_000) })).toBe("applied");
    expect(await ownerConnectView("alpha-apparel", { store, enabled: true })).toEqual({ kind: "ready", status: "charges_enabled", needsInfo: false });
  });
});

describe("tenant isolation: an owner never reads a connected account id, theirs or another tenant's", () => {
  it("the owner view is a status word only, and is keyed by the owner's own slug", async () => {
    const store = memoryConnectStore();
    await store.saveAccount("alpha-apparel", snap("acct_1ALPHAsecret", { chargesEnabled: true }), NOW);
    await store.saveAccount("bravo-apparel", snap("acct_1BRAVOsecret"), NOW);
    const alpha = await ownerConnectView("alpha-apparel", { store, enabled: true });
    const bravo = await ownerConnectView("bravo-apparel", { store, enabled: true });
    expect(alpha).toEqual({ kind: "ready", status: "charges_enabled", needsInfo: false });
    expect(bravo).toEqual({ kind: "ready", status: "onboarding_incomplete", needsInfo: false });
    for (const v of [alpha, bravo]) expect(JSON.stringify(v)).not.toMatch(/acct_/);
    // A tenant with no row sees "not connected", never another tenant's state.
    expect(await ownerConnectView("charlie-apparel", { store, enabled: true })).toEqual({ kind: "ready", status: "not_connected", needsInfo: false });
  });

  it("the store refuses one account id for two tenants", async () => {
    const store = memoryConnectStore();
    await store.saveAccount("alpha-apparel", snap("acct_1SHARED"), NOW);
    await expect(store.saveAccount("bravo-apparel", snap("acct_1SHARED"), NOW)).rejects.toThrow(/another tenant/);
  });

  it("the owner-facing modules never put an account id on the page", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    for (const file of ["src/app/control/account/shop-connect.tsx", "src/app/control/account/shop-actions.ts"]) {
      const src = readFileSync(join(process.cwd(), file), "utf8");
      expect(src, file).not.toMatch(/accountId|account_id/);
    }
  });

  it("the connect action takes the tenant from the session, never from the form", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "src/app/control/account/shop-actions.ts"), "utf8");
    expect(src).toMatch(/startConnect\(session\.slug,/);
    expect(src).not.toMatch(/formData/);
  });
});

describe("views with the flag off read nothing", () => {
  it("owner: hidden; ops: off", async () => {
    const store = memoryConnectStore();
    const throwing = { ...store, forTenant: async () => { throw new Error("read with the flag off"); }, all: async () => { throw new Error("read with the flag off"); } };
    expect(await ownerConnectView("alpha-apparel", { store: throwing, enabled: false })).toEqual({ kind: "hidden" });
    expect(await opsConnectView({ store: throwing, enabled: false })).toEqual({ kind: "off" });
  });

  it("ops with the flag on lists the account and counts each status", async () => {
    const store = memoryConnectStore();
    await store.saveAccount("alpha-apparel", snap("acct_1A", { chargesEnabled: true, payoutsEnabled: true }), NOW);
    const view = await opsConnectView({ store, enabled: true });
    expect(view.kind).toBe("rows");
    if (view.kind !== "rows") return;
    expect(view.rows[0]).toMatchObject({ tenantSlug: "alpha-apparel", accountId: "acct_1A", status: "payouts_enabled" });
    expect(view.counts.payouts_enabled).toBe(1);
  });
});

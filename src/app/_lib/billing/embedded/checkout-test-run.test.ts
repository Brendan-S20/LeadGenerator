/**
 * The checkout test run, with a fake fetch. No network, no Stripe, no database.
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { STRIPE_SANDBOX_ACCOUNT_ID } from "@/lib/providers/billing/stripe-test-setup";
import { CHECKOUT_TEST_CENTS, CheckoutTestRefusal, checkoutTestRefusals, runCheckoutTest } from "./checkout-test-run";

const SLUG = "brendan-test-roofing";
const ENV = {
  NODE_ENV: "development",
  STRIPE_SECRET_KEY: "sk_test_abc123",
  STRIPE_PUBLISHABLE_KEY: "pk_test_abc123",
  STRIPE_PRICE_FOUNDATION: "price_f1",
  STRIPE_PRICE_GROWTH: "price_g1",
  STRIPE_PRICE_COMMAND: "price_c1",
};
const PRICE = { price_f1: 14900, price_g1: 29900, price_c1: 54900 } as Record<string, number>;

function fakeStripe(over: { account?: string; amount?: Record<string, number>; livemode?: boolean } = {}) {
  const calls: Array<{ method: string; url: string; body?: string }> = [];
  const fetchImpl = vi.fn(async (url: string, init: { method: string; body?: string }) => {
    calls.push({ method: init.method, url, body: init.body });
    const path = new URL(url).pathname;
    const lm = { livemode: over.livemode ?? false };
    let json: Record<string, unknown> = { ...lm };
    if (path === "/v1/account") json = { id: over.account ?? STRIPE_SANDBOX_ACCOUNT_ID };
    else if (path.startsWith("/v1/prices/")) {
      const id = path.split("/").pop()!;
      json = { ...lm, id, unit_amount: (over.amount ?? PRICE)[id], currency: "usd", active: true, recurring: { interval: "month" } };
    } else if (path === "/v1/customers") json = { ...lm, id: "cus_t" };
    else if (path.includes("/payment_methods/") && path.endsWith("/attach")) json = { ...lm, id: path.includes("mastercard") ? "pm_t2" : "pm_t1" };
    else if (path === "/v1/subscriptions") json = { ...lm, id: "sub_t", status: "active", items: { data: [{ id: "si_t" }] } };
    else if (path.startsWith("/v1/subscriptions/")) json = { ...lm, id: "sub_t", status: "active", cancel_at_period_end: (init.body ?? "").includes("cancel_at_period_end=true") };
    return { ok: true, status: 200, json: async () => json };
  });
  return { fetchImpl, calls };
}

describe("refuses before any Stripe call", () => {
  it.each([
    ["another tenant", "reds-roofing", ENV],
    ["no slug", "", ENV],
    ["live secret key", SLUG, { ...ENV, STRIPE_SECRET_KEY: "sk_live_abc" }],
    ["restricted live key", SLUG, { ...ENV, STRIPE_SECRET_KEY: "rk_live_abc" }],
    ["live publishable key", SLUG, { ...ENV, STRIPE_PUBLISHABLE_KEY: "pk_live_abc" }],
    ["no secret key", SLUG, { ...ENV, STRIPE_SECRET_KEY: undefined }],
    ["no publishable key", SLUG, { ...ENV, STRIPE_PUBLISHABLE_KEY: undefined }],
    ["a live key in any other variable", SLUG, { ...ENV, OTHER_STRIPE_KEY: "sk_live_x" }],
    ["production database by ref", SLUG, { ...ENV, DATA_BACKEND: "postgres", SUPABASE_URL: "https://elbcbgvlkhavoebnepes.supabase.co" }],
    ["production database in DATABASE_URL", SLUG, { ...ENV, DATABASE_URL: "postgres://u@db.elbcbgvlkhavoebnepes.supabase.co:5432/postgres" }],
    ["hosted pooler", SLUG, { ...ENV, POSTGRES_URL: "postgres://u@aws-0-us-east-1.pooler.supabase.com:6543/postgres" }],
    ["Neon", SLUG, { ...ENV, DATABASE_URL: "postgres://u@ep-cool-1.us-east-2.aws.neon.tech/db" }],
    ["Amazon RDS", SLUG, { ...ENV, POSTGRES_URL: "postgres://u@db.abc.us-east-1.rds.amazonaws.com:5432/db" }],
    ["a remote PGHOST", SLUG, { ...ENV, PGHOST: "db.example.com" }],
    ["a custom Supabase domain in files mode", SLUG, { ...ENV, SUPABASE_URL: "https://api.example.com" }],
    ["a custom Supabase domain in postgres mode", SLUG, { ...ENV, DATA_BACKEND: "postgres", SUPABASE_URL: "https://api.example.com" }],
    ["an unparseable database URL", SLUG, { ...ENV, DATABASE_URL: "not a url" }],
    ["CI", SLUG, { ...ENV, CI: "true" }],
    ["Vercel production", SLUG, { ...ENV, VERCEL_ENV: "production" }],
    ["NODE_ENV production", SLUG, { ...ENV, NODE_ENV: "production" }],
    ["a missing price id", SLUG, { ...ENV, STRIPE_PRICE_GROWTH: undefined }],
  ])("%s", async (_name, slug, env) => {
    expect(checkoutTestRefusals(slug, env).length).toBeGreaterThan(0);
    const s = fakeStripe();
    await expect(runCheckoutTest(slug, env, s.fetchImpl)).rejects.toBeInstanceOf(CheckoutTestRefusal);
    expect(s.fetchImpl).not.toHaveBeenCalled();
  });

  it("the refusal never prints a key", () => {
    const text = checkoutTestRefusals("x", { ...ENV, STRIPE_SECRET_KEY: "sk_live_SECRETVALUE" }).join("\n");
    expect(text).not.toContain("SECRETVALUE");
  });
});

describe("local databases pass", () => {
  it.each([
    ["loopback SUPABASE_URL", { ...ENV, DATA_BACKEND: "postgres", SUPABASE_URL: "http://127.0.0.1:54321" }],
    ["localhost DATABASE_URL", { ...ENV, DATABASE_URL: "postgres://u@localhost:5432/db" }],
    ["local socket PGHOST", { ...ENV, PGHOST: "/tmp" }],
    ["no database at all", ENV],
  ])("%s", (_n, env) => {
    expect(checkoutTestRefusals(SLUG, env)).toEqual([]);
  });
});

describe("refuses before any write", () => {
  it("a key from another Stripe account", async () => {
    const s = fakeStripe({ account: "acct_other" });
    await expect(runCheckoutTest(SLUG, ENV, s.fetchImpl)).rejects.toThrow(/sandbox account/);
    expect(s.calls.every((c) => c.method === "GET")).toBe(true);
  });
  it.each([["foundation", "price_f1"], ["growth", "price_g1"], ["command", "price_c1"]])("a %s price that is not its own amount", async (_t, id) => {
    const s = fakeStripe({ amount: { ...PRICE, [id]: 100 } });
    await expect(runCheckoutTest(SLUG, ENV, s.fetchImpl)).rejects.toThrow(/Nothing was written/);
    expect(s.calls.every((c) => c.method === "GET")).toBe(true);
  });
  it("a livemode answer stops the run at once", async () => {
    const s = fakeStripe({ livemode: true });
    await expect(runCheckoutTest(SLUG, ENV, s.fetchImpl)).rejects.toThrow(/livemode false/);
    expect(s.calls.every((c) => c.method === "GET")).toBe(true);
  });
});

describe("the four steps, in test mode", () => {
  it("pays Foundation, changes to Growth, updates the card, cancels at period end", async () => {
    const s = fakeStripe();
    const report = await runCheckoutTest(SLUG, ENV, s.fetchImpl);
    expect(report.steps.map((x) => x.step)).toEqual(["pay", "plan_change", "card_update", "cancel"]);
    expect(report.steps.at(-1)!.status).toBe("cancels_at_period_end");
    const subscribe = s.calls.find((c) => c.method === "POST" && new URL(c.url).pathname === "/v1/subscriptions")!;
    expect(subscribe.body).toContain("items%5B0%5D%5Bprice%5D=price_f1");
    expect(subscribe.body).toContain("metadata%5Bslug%5D=brendan-test-roofing");
    expect(s.calls.some((c) => (c.body ?? "").includes("items%5B0%5D%5Bprice%5D=price_g1"))).toBe(true);
    expect(s.calls.some((c) => c.url.includes("pm_card_mastercard/attach"))).toBe(true);
  });
  it("lists nothing: every answer it reads is a single object carrying livemode (Stripe list objects do not)", async () => {
    const s = fakeStripe();
    await runCheckoutTest(SLUG, ENV, s.fetchImpl);
    expect(s.calls.some((c) => new URL(c.url).pathname.endsWith("/payment_methods"))).toBe(false);
    expect(s.calls.filter((c) => c.method === "POST" && new URL(c.url).pathname === "/v1/subscriptions")).toHaveLength(1);
  });
  it("only calls api.stripe.com, never a Payment Link, hosted checkout or charge", async () => {
    const s = fakeStripe();
    await runCheckoutTest(SLUG, ENV, s.fetchImpl);
    for (const c of s.calls) {
      expect(new URL(c.url).host).toBe("api.stripe.com");
      expect(c.url).not.toMatch(/payment_links|checkout\/sessions|\/v1\/charges|buy\.stripe\.com/);
    }
  });
  it("prices stay $149, $299, $549", () => {
    expect(CHECKOUT_TEST_CENTS).toEqual({ foundation: 14900, growth: 29900, command: 54900 });
  });
});

describe("nothing runs it on its own", () => {
  const root = process.cwd();
  it("the module has no top-level call and the source names no hosted link", () => {
    const src = readFileSync(join(root, "src/app/_lib/billing/embedded/checkout-test-run.ts"), "utf8");
    expect(src).not.toMatch(/buy\.stripe\.com|STRIPE_PAYMENT_LINK/);
    expect(src).not.toMatch(/^(await |void |runCheckoutTest\()/m);
  });
  it("the script needs --execute before any network call", () => {
    const src = readFileSync(join(root, "scripts/checkout-test-run.ts"), "utf8");
    expect(src.indexOf('argv.includes("--execute")')).toBeGreaterThan(-1);
    expect(src.indexOf("if (!execute)")).toBeLessThan(src.indexOf("runCheckoutTest(slug"));
  });
  it("no package script, CI workflow or app code calls it", () => {
    expect(readFileSync(join(root, "package.json"), "utf8")).not.toContain("checkout-test-run");
    const wf = join(root, ".github/workflows");
    if (existsSync(wf)) for (const f of readdirSync(wf)) expect(readFileSync(join(wf, f), "utf8")).not.toContain("checkout-test-run");
  });
});

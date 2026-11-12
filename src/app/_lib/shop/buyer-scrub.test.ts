import { describe, expect, it } from "vitest";
import { hoodieDraft } from "@/app/_lib/shop/testing";
import { memoryCatalogStore, type CatalogProduct } from "@/lib/providers/db/shop-catalog";
import { BUYER_RETENTION_AFTER_CLOSE_DAYS, BUYER_RETENTION_AFTER_PLAN_END_DAYS, BUYER_RETENTION_DAYS, buyerPurgeCeiling, memoryOrderStore, type PaidOrderInput, type ShopOrderStore } from "@/lib/providers/db/shop-orders";
import { handleBuyerScrubCron, type BuyerScrubRouteDeps } from "@/app/api/cron/shop-buyer-scrub/handler";
import { runBuyerScrub, scrubNamedOrders, SCRUB_GRACE_DAYS } from "./buyer-scrub";

/**
 * Compliance ruling 2026-11-12 (issue #177), S1 to S4: the buyer-detail
 * retention rule in the memory store, the daily scrub, the plan-end
 * shortening, the deletion CLI's scrub, and the cron handler's posture.
 */

const A = "alpha-apparel";
const DAY = 24 * 60 * 60 * 1000;
const PAID = new Date("2026-11-11T15:05:00Z");
const ACT = { by: "owner:a", at: PAID };

async function setup() {
  const catalog = memoryCatalogStore();
  const hoodie = await catalog.saveProduct(A, hoodieDraft(), ACT);
  const store = memoryOrderStore({ catalog });
  return { store, hoodie };
}

function paid(hoodie: CatalogProduct, session: string, over: Partial<PaidOrderInput> = {}): PaidOrderInput {
  const v = hoodie.variants[0]!;
  return {
    tenantSlug: A,
    checkoutSessionId: session,
    paymentIntentId: `pi_${session.slice(8)}`,
    accountId: "acct_1TESTalpha",
    fulfillment: "ship",
    shippingLabel: "Standard",
    shippingCents: 600,
    subtotalCents: 3800,
    taxCents: 0,
    totalCents: 4400,
    taxChoice: "off",
    buyerName: "Pat Buyer",
    buyerEmail: "pat@buyer.test",
    address: { name: "Pat Buyer", line1: "1 Main St", line2: "Apt 2", city: "Lansing", state: "MI", postalCode: "48901", country: "US" },
    pickupInstructions: null,
    lines: [{ productId: hoodie.id, productName: hoodie.name, variantId: v.id, variantLabel: "Size S, Color Black", personalization: "Sam", qty: 1, unitCents: 3800, totalCents: 3800 }],
    paidAt: PAID,
    ...over,
  };
}

const created = async (store: ShopOrderStore, input: PaidOrderInput, evt: string) => {
  const r = await store.recordPaid(evt, input);
  if (r.outcome !== "created") throw new Error(r.outcome);
  return r.order;
};

describe("S1: the retention date", () => {
  it("starts at paid plus 365 days, drops to 180 days after the first close, and never moves later", async () => {
    const { store, hoodie } = await setup();
    const order = await created(store, paid(hoodie, "cs_test_1"), "evt_1");
    expect(order.buyerPurgeAfter).toEqual(new Date(PAID.getTime() + BUYER_RETENTION_DAYS * DAY));
    const closeAt = new Date(PAID.getTime() + 3 * DAY);
    const done = await store.setStatus(A, order.id, "fulfilled", { by: "owner:a", at: closeAt });
    expect(done.buyerPurgeAfter).toEqual(new Date(closeAt.getTime() + BUYER_RETENTION_AFTER_CLOSE_DAYS * DAY));
    expect(buyerPurgeCeiling(done)).toEqual(done.buyerPurgeAfter);
    // A later refund does not push it out again.
    await store.applyRefund("evt_r", { accountId: "acct_1TESTalpha", paymentIntentId: "pi_1", refundCents: 4400, fully: true, at: new Date(PAID.getTime() + 400 * DAY) });
    expect((await store.order(A, order.id))!.buyerPurgeAfter).toEqual(done.buyerPurgeAfter);
    // Shortening only ever moves it earlier.
    expect(await store.shortenBuyerRetention(A, new Date(PAID.getTime() + 500 * DAY))).toBe(0);
    expect(await store.shortenBuyerRetention(A, new Date(PAID.getTime() + 10 * DAY))).toBe(1);
    expect((await store.order(A, order.id))!.buyerPurgeAfter).toEqual(new Date(PAID.getTime() + 10 * DAY));
    expect(await store.shortenBuyerRetention("bravo-apparel", new Date(PAID.getTime()))).toBe(0);
  });
});

describe("S2: the scrub", () => {
  it("removes exactly the buyer fields at the date, keeps the bookkeeping, runs once, and is idempotent on a replay", async () => {
    const { store, hoodie } = await setup();
    const due = await created(store, paid(hoodie, "cs_test_1"), "evt_1");
    const fresh = await created(store, paid(hoodie, "cs_test_2", { paidAt: new Date(PAID.getTime() + 200 * DAY) }), "evt_2");
    const now = new Date(PAID.getTime() + (BUYER_RETENTION_DAYS + 1) * DAY);
    expect(await store.scrubCounts(now, SCRUB_GRACE_DAYS)).toEqual({ pastPurge: 1, overdue: 0 });
    expect(await store.scrubExpired(now)).toBe(1);
    expect(await store.scrubExpired(now)).toBe(0);
    const scrubbed = (await store.order(A, due.id))!;
    expect(scrubbed.buyerName).toBeNull();
    expect(scrubbed.buyerEmail).toBeNull();
    expect(scrubbed.address).toEqual({ name: "", line1: "", line2: null, city: "", state: "MI", postalCode: "", country: "US" });
    expect(scrubbed.lines[0]!.personalization).toBeNull();
    expect(scrubbed.buyerScrubbedAt).toEqual(now);
    expect(scrubbed.lines[0]!.productName).toBe("Club hoodie");
    expect(scrubbed.totalCents).toBe(4400);
    expect(scrubbed.shippingLabel).toBe("Standard");
    expect(scrubbed.checkoutSessionId).toBe("cs_test_1");
    expect(scrubbed.status).toBe("paid");
    const untouched = (await store.order(A, fresh.id))!;
    expect(untouched.buyerName).toBe("Pat Buyer");
    expect(untouched.buyerScrubbedAt).toBeNull();
    expect(JSON.stringify(scrubbed)).not.toMatch(/Pat Buyer|pat@|Main St|48901|Lansing|Sam/);
  });

  it("the run: shortens for ended plans, scrubs what is due, and reports rows overdue by more than the grace as a failure", async () => {
    const { store, hoodie } = await setup();
    await created(store, paid(hoodie, "cs_test_1"), "evt_1");
    await created(store, paid(hoodie, "cs_test_2", { tenantSlug: "bravo-apparel", checkoutSessionId: "cs_test_2" }), "evt_2");
    const endedAt = new Date(PAID.getTime() + 20 * DAY);
    const now = new Date(endedAt.getTime() + (BUYER_RETENTION_AFTER_PLAN_END_DAYS + 1) * DAY);
    const out = await runBuyerScrub({ store, now: () => now, ended: async () => [{ slug: A, endedAt }] });
    expect(out).toEqual({ status: "scrubbed", scrubbed: 1, shortened: 1, pastPurge: 0, overdue: 0 });
    expect((await store.forTenant(A))[0]!.buyerScrubbedAt).toEqual(now);
    expect((await store.forTenant("bravo-apparel"))[0]!.buyerName).toBe("Pat Buyer");
    // A store whose scrub leaves overdue rows (here, one that refuses to scrub) is reported, counts only.
    const stuck: ShopOrderStore = { ...store, scrubExpired: async () => 0, scrubCounts: async () => ({ pastPurge: 3, overdue: 2 }) };
    expect(await runBuyerScrub({ store: stuck, now: () => now, ended: async () => [] })).toEqual({ status: "rows_overdue", scrubbed: 0, shortened: 0, pastPurge: 3, overdue: 2 });
    const broken: ShopOrderStore = { ...store, scrubExpired: async () => { throw new Error("db down"); } };
    expect(await runBuyerScrub({ store: broken, now: () => now, ended: async () => [] })).toEqual({ status: "failed", error: "Error" });
    expect(await runBuyerScrub({ store: null, now: () => now, ended: async () => [] })).toEqual({ status: "no_store" });
  });

  it("S3: a canceled tenant's order is scrubbed within 30 days of the plan's end", async () => {
    const { store, hoodie } = await setup();
    await created(store, paid(hoodie, "cs_test_1"), "evt_1");
    const endedAt = new Date(PAID.getTime() + 5 * DAY);
    const deadline = new Date(endedAt.getTime() + BUYER_RETENTION_AFTER_PLAN_END_DAYS * DAY);
    const dayBefore = await runBuyerScrub({ store, now: () => new Date(deadline.getTime() - DAY), ended: async () => [{ slug: A, endedAt }] });
    expect(dayBefore).toMatchObject({ status: "scrubbed", scrubbed: 0, shortened: 1 });
    const onTheDay = await runBuyerScrub({ store, now: () => deadline, ended: async () => [{ slug: A, endedAt }] });
    expect(onTheDay).toMatchObject({ status: "scrubbed", scrubbed: 1 });
    expect((await store.forTenant(A))[0]!.buyerEmail).toBeNull();
  });

  it("S4: a buyer's request scrubs the named orders of one tenant now, counts only, and another tenant's ids do nothing", async () => {
    const { store, hoodie } = await setup();
    const a = await created(store, paid(hoodie, "cs_test_1"), "evt_1");
    const b = await created(store, paid(hoodie, "cs_test_2", { checkoutSessionId: "cs_test_2" }), "evt_2");
    expect(await scrubNamedOrders("bravo-apparel", [a.id], { store, now: () => PAID })).toEqual({ status: "scrubbed", scrubbed: 0 });
    expect(await scrubNamedOrders(A, [a.id, "00000000-0000-4000-8000-000000000000"], { store, now: () => PAID })).toEqual({ status: "scrubbed", scrubbed: 1 });
    expect((await store.order(A, a.id))!.buyerName).toBeNull();
    expect((await store.order(A, b.id))!.buyerName).toBe("Pat Buyer");
    expect(await scrubNamedOrders(A, [a.id], { store: null, now: () => PAID })).toEqual({ status: "no_store" });
  });
});

describe("the cron handler", () => {
  const ENV = { CRON_SECRET: "c".repeat(32) };
  const AUTH = `Bearer ${ENV.CRON_SECRET}`;
  const deps = (scrub: BuyerScrubRouteDeps["scrub"], env: Readonly<Record<string, string | undefined>> = ENV): BuyerScrubRouteDeps => ({ env, scrub });

  it("refuses without the bearer secret, or with CRON_SECRET unset, before running anything", async () => {
    let ran = 0;
    const counting: BuyerScrubRouteDeps["scrub"] = async () => { ran += 1; return { status: "no_store" }; };
    expect((await handleBuyerScrubCron(null, deps(counting))).status).toBe(404);
    expect((await handleBuyerScrubCron("Bearer wrong", deps(counting))).status).toBe(404);
    expect((await handleBuyerScrubCron(AUTH, deps(counting, {}))).status).toBe(404);
    expect(ran).toBe(0);
  });

  it("a clean run is 200 with counts only; overdue rows or a failure are 500 so the cron alert fires", async () => {
    const ok = await handleBuyerScrubCron(AUTH, deps(async () => ({ status: "scrubbed", scrubbed: 2, shortened: 1, pastPurge: 0, overdue: 0 })));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ status: "scrubbed", scrubbed: 2, shortened: 1, pastPurge: 0, overdue: 0 });
    expect((await handleBuyerScrubCron(AUTH, deps(async () => ({ status: "rows_overdue", scrubbed: 0, shortened: 0, pastPurge: 1, overdue: 1 })))).status).toBe(500);
    expect((await handleBuyerScrubCron(AUTH, deps(async () => ({ status: "failed", error: "DbError" })))).status).toBe(500);
    expect((await handleBuyerScrubCron(AUTH, deps(async () => { throw new Error("boom"); }))).status).toBe(500);
  });

  it("vercel.json schedules it once a day, and the CLI is registered", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const vercel = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as { crons: { path: string; schedule: string }[] };
    expect(vercel.crons.filter((c) => c.path === "/api/cron/shop-buyer-scrub")).toEqual([{ path: "/api/cron/shop-buyer-scrub", schedule: "50 4 * * *" }]);
    const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")) as { scripts: Record<string, string> };
    expect(pkg.scripts["shop:buyer-delete"]).toBe("tsx scripts/shop-buyer-delete.ts");
  });
});

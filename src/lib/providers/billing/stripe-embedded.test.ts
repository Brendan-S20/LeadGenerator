/**
 * The embedded Stripe adapter against a scripted fetch (ADR-0067). No key is
 * real and nothing leaves the process. Pins: the account gate before any call,
 * the elements session body and idempotency, ownership checks, undo and the
 * cancel stamp, card update, past-due, 3DS, and ADR-0025 (no /pay, /finalize,
 * auto_advance).
 */
import { describe, expect, it } from "vitest";
import { embeddedStripe, EmbeddedRefusal, CANCEL_STAMP_KEY } from "./stripe-embedded";
import { STRIPE_SANDBOX_ACCOUNT_ID } from "./stripe-test-setup";

const KEY = "sk_test_51FAKEembeddedKey0123456789";
const SLUG = "brendan-test-roofing";
const CS = "cs_test_embedded1";
const SUB = "sub_embedded1";
const CUS = "cus_owner1";
const PRICE = "price_1TESTfoundation149";
const env = { STRIPE_SECRET_KEY: KEY, STRIPE_PRICE_FOUNDATION: PRICE, BILLING_TIER_SALE: undefined } as Record<string, string | undefined>;
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });

type Req = { method: string; path: string; query: URLSearchParams; headers: Headers; body: string };
function world(over: { sub?: Record<string, unknown>; session?: Record<string, unknown>; account?: string; routes?: Record<string, (r: Req) => Response> } = {}) {
  const calls: Req[] = [];
  const sub = { id: SUB, livemode: false, status: "active", customer: CUS, cancel_at_period_end: false, cancel_at: null, metadata: { slug: SLUG }, items: { data: [{ current_period_end: 1_900_000_000, price: PRICE }] }, ...over.sub };
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const r: Req = { method: (init?.method ?? "GET").toUpperCase(), path: url.pathname, query: url.searchParams, headers: new Headers(init?.headers), body: typeof init?.body === "string" ? init.body : "" };
    calls.push(r);
    // Stripe reads one path per `expand[]` entry: a comma-joined value is a 400, here as there.
    const sent = r.method === "GET" ? r.query : new URLSearchParams(r.body);
    if ([...sent].some(([k, v]) => k.startsWith("expand[") && v.includes(","))) return json({ error: { type: "invalid_request_error", message: "This property cannot be expanded." } }, 400);
    const hit = over.routes?.[`${r.method} ${r.path}`];
    if (hit) return hit(r);
    if (r.path === "/v1/account") return json({ id: over.account ?? STRIPE_SANDBOX_ACCOUNT_ID });
    if (r.path === `/v1/customers/${CUS}`) return json({ id: CUS });
    if (r.path === `/v1/checkout/sessions/${CS}`) return json({ id: CS, livemode: false, status: "complete", ui_mode: "elements", client_reference_id: SLUG, subscription: sub, ...over.session });
    if (r.method === "POST" && r.path === `/v1/subscriptions/${SUB}`) return json({ ...sub, ...(r.body.includes("cancel_at_period_end=false") ? { cancel_at_period_end: false } : {}), ...(r.body.includes("default_payment_method=") ? { default_payment_method: "pm_new1" } : {}) });
    return json({ error: { code: "resource_missing" } }, 404);
  }) as typeof fetch;
  return { calls, stripe: embeddedStripe({ env, fetchImpl, now: () => new Date("2026-11-24T12:00:00Z") }) };
}

describe("gate before any call", () => {
  it("a live key never reaches Stripe", async () => {
    const calls: unknown[] = [];
    const s = embeddedStripe({ env: { ...env, STRIPE_SECRET_KEY: "sk_live_51FAKElive0123456789" }, fetchImpl: (async () => { calls.push(1); return json({}); }) as typeof fetch });
    await expect(s.owns(CS, SLUG)).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });
  it("a key of another account is refused after one GET /v1/account", async () => {
    const w = world({ account: "acct_someoneelse" });
    await expect(w.stripe.owns(CS, SLUG)).rejects.toThrow(/sandbox/);
    expect(w.calls.map((c) => c.path)).toEqual(["/v1/account"]);
  });
});

describe("verifySandbox", () => {
  // Each case has its own key: the adapter remembers a verified key for the process.
  function accountWorld(account: string, key: string) {
    const paths: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      paths.push(url.pathname);
      return url.pathname === "/v1/account" ? json({ id: account }) : json({ error: { code: "resource_missing" } }, 404);
    }) as typeof fetch;
    return { paths, stripe: embeddedStripe({ env: { ...env, STRIPE_SECRET_KEY: key }, fetchImpl }) };
  }
  it("a key of another account is refused after one GET /v1/account", async () => {
    const w = accountWorld("acct_someoneelse", "sk_test_51FAKEverifyOther0123456789");
    await expect(w.stripe.verifySandbox()).rejects.toThrow(/sandbox/);
    expect(w.paths).toEqual(["/v1/account"]);
  });
  it("the sandbox account's key passes after one GET /v1/account", async () => {
    const w = accountWorld(STRIPE_SANDBOX_ACCOUNT_ID, "sk_test_51FAKEverifyOwn0123456789");
    await expect(w.stripe.verifySandbox()).resolves.toBeUndefined();
    expect(w.paths).toEqual(["/v1/account"]);
  });
  it("a live key is refused with no call", async () => {
    const w = accountWorld(STRIPE_SANDBOX_ACCOUNT_ID, "sk_live_51FAKEverifyLive0123456789");
    await expect(w.stripe.verifySandbox()).rejects.toThrow();
    expect(w.paths).toEqual([]);
  });
});

describe("openSession", () => {
  const args = { slug: SLUG, tier: "foundation" as const, email: "owner@example.com", dedupeScope: "none", termsAccepted: true };
  it("posts ui_mode=elements with the tier price, slug, terms stamp, no success_url", async () => {
    const w = world({ routes: { "POST /v1/checkout/sessions": () => json({ id: CS, livemode: false, ui_mode: "elements", client_secret: "cs_test_embedded1_secret_x", client_reference_id: SLUG }) } });
    const out = await w.stripe.openSession(args);
    expect(out.clientSecret).toContain("secret");
    const post = w.calls.find((c) => c.path === "/v1/checkout/sessions")!;
    const p = new URLSearchParams(post.body);
    expect(p.get("ui_mode")).toBe("elements");
    expect(p.get("line_items[0][price]")).toBe(PRICE);
    expect(p.get("client_reference_id")).toBe(SLUG);
    expect(p.get("metadata[terms_embedded]")).toBe("accepted");
    expect(p.get("customer_email")).toBe("owner@example.com");
    expect(p.get("payment_method_types[0]")).toBe("card");
    expect(p.has("return_url")).toBe(false);
    expect(p.has("success_url")).toBe(false);
    expect(p.has("cancel_url")).toBe(false);
    expect(post.headers.get("Idempotency-Key")).toMatch(/\S+/);
  });
  it("double submit, sequential and concurrent, sends the same idempotency key", async () => {
    const w = world({ routes: { "POST /v1/checkout/sessions": () => json({ id: CS, livemode: false, ui_mode: "elements", client_secret: "s_1", client_reference_id: SLUG }) } });
    await w.stripe.openSession(args);
    await Promise.all([w.stripe.openSession(args), w.stripe.openSession(args)]);
    const keys = w.calls.filter((c) => c.path === "/v1/checkout/sessions").map((c) => c.headers.get("Idempotency-Key"));
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(1);
  });
  it("a different dedupe scope (an earlier plan) is a different key", async () => {
    const w = world({ routes: { "POST /v1/checkout/sessions": () => json({ id: CS, livemode: false, ui_mode: "elements", client_secret: "s_1", client_reference_id: SLUG }) } });
    await w.stripe.openSession(args);
    await w.stripe.openSession({ ...args, dedupeScope: "cs_test_old" });
    const keys = w.calls.filter((c) => c.path === "/v1/checkout/sessions").map((c) => c.headers.get("Idempotency-Key"));
    expect(new Set(keys).size).toBe(2);
  });
  it("refuses an answer that is a live or hosted session", async () => {
    const w = world({ routes: { "POST /v1/checkout/sessions": () => json({ id: CS, livemode: false, ui_mode: "hosted", client_secret: "s_1", client_reference_id: SLUG }) } });
    await expect(w.stripe.openSession(args)).rejects.toThrow();
  });
  it("a session with no hosted url parses on reopen; a hosted one does not reopen", async () => {
    const open = { status: "open", client_secret: "cs_secret" };
    expect(await world({ session: open, routes: {} }).stripe.reopen(CS, SLUG)).toBe("cs_secret");
    expect(await world({ session: { ...open, ui_mode: "hosted" } }).stripe.reopen(CS, SLUG)).toBeNull();
    expect(await world({ session: { ...open, client_reference_id: "reds-roofing" } }).stripe.reopen(CS, SLUG)).toBeNull();
  });
});

describe("ownership", () => {
  it("another owner's session is refused", async () => {
    await expect(world({ session: { client_reference_id: "reds-roofing" } }).stripe.owns(CS, SLUG)).rejects.toMatchObject({ code: "not_ours" });
  });
  it("a subscription stamped for another slug is refused", async () => {
    await expect(world({ sub: { metadata: { slug: "reds-roofing" } } }).stripe.owns(CS, SLUG)).rejects.toMatchObject({ code: "not_ours" });
  });
  it("a live subscription is refused", async () => {
    await expect(world({ sub: { livemode: true } }).stripe.owns(CS, SLUG)).rejects.toBeInstanceOf(EmbeddedRefusal);
  });
  it("a browser-shaped id is refused before any request", async () => {
    const w = world();
    await expect(w.stripe.owns("cs_live_x", SLUG)).rejects.toMatchObject({ code: "not_ours" });
    expect(w.calls).toHaveLength(0);
  });
});

describe("expand entries", () => {
  const expands = (calls: Req[]) => calls.find((c) => c.path === `/v1/checkout/sessions/${CS}`)!.query.getAll("expand[]");
  it("read() sends the subscription and its card as separate entries and succeeds", async () => {
    const card = { id: "pm_card1", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2030 } };
    const w = world({ sub: { default_payment_method: card } });
    await expect(w.stripe.read(CS, SLUG)).resolves.toMatchObject({ status: "active", card: { last4: "4242" } });
    expect(expands(w.calls)).toEqual(["subscription", "subscription.default_payment_method"]);
  });
  it("pendingPlanStep sends the subscription and its invoice secret as separate entries", async () => {
    const w = world();
    await expect(w.stripe.pendingPlanStep(CS, SLUG, "foundation")).resolves.toBeNull();
    expect(expands(w.calls)).toEqual(["subscription", "subscription.latest_invoice.confirmation_secret"]);
  });
  it("an ownership check expands the subscription only", async () => {
    const w = world();
    await w.stripe.owns(CS, SLUG);
    expect(expands(w.calls)).toEqual(["subscription"]);
  });
});

describe("undoCancel", () => {
  const scheduled = { cancel_at_period_end: true, cancel_at: 1_900_000_000 };
  it("clears a cancel this app stamped", async () => {
    const w = world({ sub: { ...scheduled, metadata: { slug: SLUG, [CANCEL_STAMP_KEY]: "owner" } } });
    await w.stripe.undoCancel(CS, SLUG);
    const post = w.calls.find((c) => c.method === "POST" && c.path === `/v1/subscriptions/${SUB}`)!;
    expect(post.body).toContain("cancel_at_period_end=false");
  });
  it("refuses a cancel it did not schedule, and posts nothing", async () => {
    const w = world({ sub: scheduled });
    await expect(w.stripe.undoCancel(CS, SLUG)).rejects.toMatchObject({ code: "not_ours" });
    expect(w.calls.some((c) => c.method === "POST")).toBe(false);
  });
  it("never reverses an ended subscription", async () => {
    const w = world({ sub: { status: "canceled", ...scheduled, metadata: { slug: SLUG, [CANCEL_STAMP_KEY]: "owner" } } });
    await expect(w.stripe.undoCancel(CS, SLUG)).rejects.toMatchObject({ code: "ended" });
    expect(w.calls.some((c) => c.method === "POST")).toBe(false);
  });
  it("nothing scheduled is a no-op", async () => {
    const w = world();
    await w.stripe.undoCancel(CS, SLUG);
    expect(w.calls.some((c) => c.method === "POST")).toBe(false);
  });
});

describe("card update", () => {
  const si = (over: Record<string, unknown> = {}) => ({ id: "seti_1", livemode: false, status: "succeeded", customer: CUS, payment_method: "pm_new1", metadata: { purpose: "card_update", slug: SLUG, subscription: SUB }, ...over });
  const run = (over: Record<string, unknown>) => {
    const w = world({ routes: { "GET /v1/setup_intents/seti_1": () => json(si(over)), "GET /v1/invoices": () => json({ data: [] }) } });
    return { w, p: w.stripe.finishCardUpdate(CS, SLUG, "seti_1") };
  };
  it("sets the default payment method of the subscription", async () => {
    const { w, p } = run({});
    expect(await p).toEqual({ settled: true });
    expect(w.calls.find((c) => c.method === "POST" && c.path === `/v1/subscriptions/${SUB}`)!.body).toContain("default_payment_method=pm_new1");
  });
  it.each([
    ["another customer's", { customer: "cus_other" }],
    ["not succeeded", { status: "requires_action" }],
    ["wrong purpose", { metadata: { slug: SLUG, subscription: SUB } }],
    ["another subscription", { metadata: { purpose: "card_update", slug: SLUG, subscription: "sub_other" } }],
    ["live", { livemode: true }],
  ])("refuses a SetupIntent that is %s, and changes nothing", async (_n, over) => {
    const { w, p } = run(over);
    await expect(p).rejects.toMatchObject({ code: "setup_mismatch" });
    expect(w.calls.some((c) => c.method === "POST")).toBe(false);
  });
  it("refuses a malformed id before any request", async () => {
    const w = world();
    await expect(w.stripe.finishCardUpdate(CS, SLUG, "pm_123")).rejects.toMatchObject({ code: "setup_mismatch" });
    expect(w.calls).toHaveLength(0);
  });
  it("startCardUpdate: the same key inside ten minutes, for a double click", async () => {
    const w = world({ routes: { "POST /v1/setup_intents": () => json(si({ client_secret: "seti_1_secret_z" })), "GET /v1/setup_intents/seti_1": () => json(si({ status: "requires_payment_method", client_secret: "seti_1_secret_z" })) } });
    await w.stripe.startCardUpdate(CS, SLUG);
    await w.stripe.startCardUpdate(CS, SLUG);
    const keys = w.calls.filter((c) => c.method === "POST" && c.path === "/v1/setup_intents").map((c) => c.headers.get("Idempotency-Key"));
    expect(new Set(keys).size).toBe(1);
  });
});

describe("repeat use inside one window", () => {
  it("a second card update after a saved one gets a fresh SetupIntent, not the used one", async () => {
    let n = 0;
    const si = (id: string, status: string) => ({ id, livemode: false, status, customer: CUS, client_secret: `${id}_secret_z` });
    const w = world({ routes: { "POST /v1/setup_intents": () => json(si(`seti_${(n += 1)}`, "requires_payment_method")), "GET /v1/setup_intents/seti_1": () => json(si("seti_1", "succeeded")), "GET /v1/setup_intents/seti_2": () => json(si("seti_2", "requires_payment_method")) } });
    expect(await w.stripe.startCardUpdate(CS, SLUG)).toBe("seti_2_secret_z");
    const keys = w.calls.filter((c) => c.method === "POST" && c.path === "/v1/setup_intents").map((c) => c.headers.get("Idempotency-Key"));
    expect(new Set(keys).size).toBe(2);
  });
  it("cancel stamp and undo carry no derived key, so a second cancel or undo is never answered from a saved one", async () => {
    const w = world();
    expect(await w.stripe.stampCancel(CS, SLUG)).toBe(true);
    const u = world({ sub: { cancel_at_period_end: true, metadata: { slug: SLUG, [CANCEL_STAMP_KEY]: "owner" } } });
    await u.stripe.undoCancel(CS, SLUG);
    const posts = [...w.calls, ...u.calls].filter((c) => c.method === "POST");
    expect(posts).toHaveLength(2);
    for (const p of posts) expect(p.headers.get("Idempotency-Key")).toBeNull();
  });
  it("a cancel somebody else scheduled is never stamped as the owner's", async () => {
    const w = world({ sub: { cancel_at_period_end: true, cancel_at: 1_900_000_000 } });
    expect(await w.stripe.stampCancel(CS, SLUG)).toBe(false);
    expect(w.calls.some((c) => c.method === "POST")).toBe(false);
  });
});

describe("past due and 3DS", () => {
  const intent = (status: string) => () => json({ id: "pi_1", livemode: false, status });
  const inv = { data: [{ id: "in_1", amount_due: 14900, currency: "usd" }] };
  const full = { id: "in_1", livemode: false, status: "open", amount_due: 14900, customer: CUS, confirmation_secret: { client_secret: "pi_1_secret_a" }, parent: { subscription_details: { subscription: SUB } } };
  it("hands back the open invoice's own payment secret, and pays nothing server side", async () => {
    const w = world({ sub: { status: "past_due" }, routes: { "GET /v1/invoices": () => json(inv), "GET /v1/invoices/in_1": () => json(full), "GET /v1/payment_intents/pi_1": intent("requires_payment_method") } });
    expect(await w.stripe.pastDueSecret(CS, SLUG)).toBe("pi_1_secret_a");
    expect(w.calls.some((c) => c.method === "POST")).toBe(false);
  });
  it("refuses an invoice of another customer, and an active subscription", async () => {
    const other = world({ sub: { status: "past_due" }, routes: { "GET /v1/invoices": () => json(inv), "GET /v1/invoices/in_1": () => json({ ...full, customer: "cus_other" }) } });
    await expect(other.stripe.pastDueSecret(CS, SLUG)).rejects.toMatchObject({ code: "not_ours" });
    await expect(world({ sub: { status: "canceled" } }).stripe.pastDueSecret(CS, SLUG)).rejects.toMatchObject({ code: "not_past_due" });
  });
  it("two open invoices is refused, not guessed", async () => {
    const w = world({ sub: { status: "past_due" }, routes: { "GET /v1/invoices": () => json({ data: [...inv.data, { ...inv.data[0], id: "in_2" }] }) } });
    await expect(w.stripe.pastDueSecret(CS, SLUG)).rejects.toMatchObject({ code: "unavailable" });
  });
  const due = (status: string) =>
    world({ sub: { status: "past_due" }, routes: { "GET /v1/invoices": () => json(inv), "GET /v1/invoices/in_1": () => json(full), "GET /v1/payment_intents/pi_1": intent(status) } });
  it.each(["processing", "succeeded", "requires_capture"])("a payment that is %s gets no secret and reads as pending", async (status) => {
    await expect(due(status).stripe.pastDueSecret(CS, SLUG)).rejects.toMatchObject({ code: "payment_pending" });
    expect((await due(status).stripe.read(CS, SLUG)).paymentPending).toBe(true);
  });
  // A failed or rejected payment, and a bank check nobody has finished, charge nothing: the owner can still pay.
  it.each(["requires_payment_method", "requires_confirmation", "requires_action", "canceled"])("a payment that is %s can be paid again", async (status) => {
    expect(await due(status).stripe.pastDueSecret(CS, SLUG)).toBe("pi_1_secret_a");
    expect((await due(status).stripe.read(CS, SLUG)).paymentPending).toBe(false);
  });
  it("a subscription Stripe already calls active gets no secret while our record catches up", async () => {
    await expect(world().stripe.pastDueSecret(CS, SLUG)).rejects.toMatchObject({ code: "payment_pending" });
    expect((await world().stripe.read(CS, SLUG)).paymentPending).toBe(true);
  });
  it("a paid latest invoice with the subscription not yet caught up is pending too", async () => {
    const w = () => world({ sub: { status: "past_due", latest_invoice: "in_1" }, routes: { "GET /v1/invoices": () => json({ data: [] }), "GET /v1/invoices/in_1": () => json({ ...full, status: "paid" }) } });
    await expect(w().stripe.pastDueSecret(CS, SLUG)).rejects.toMatchObject({ code: "payment_pending" });
    expect((await w().stripe.read(CS, SLUG)).paymentPending).toBe(true);
  });
  const waiting = (status: string) =>
    world({
      sub: { pending_update: { subscription_items: [{ price: PRICE }] }, latest_invoice: { id: "in_9", confirmation_secret: { client_secret: "pi_9_secret_b" } } },
      routes: { "GET /v1/payment_intents/pi_9": () => json({ id: "pi_9", livemode: false, status }) },
    });
  it("a pending change whose payment needs the bank is a 3DS step", async () => {
    expect(await waiting("requires_action").stripe.pendingPlanStep(CS, SLUG, "foundation")).toEqual({ secret: "pi_9_secret_b" });
  });
  it("a pending change whose card was refused is declined", async () => {
    expect(await waiting("requires_payment_method").stripe.pendingPlanStep(CS, SLUG, "foundation")).toBe("declined");
  });
  it("no pending change for that tier is null", async () => {
    expect(await world().stripe.pendingPlanStep(CS, SLUG, "foundation")).toBeNull();
  });
});

describe("ADR-0025 and key hygiene", () => {
  it("no request ever goes to /pay or /finalize, or sets auto_advance=true", async () => {
    const w = world({ sub: { status: "past_due", cancel_at_period_end: true, metadata: { slug: SLUG, [CANCEL_STAMP_KEY]: "owner" } }, routes: { "GET /v1/invoices": () => json({ data: [] }) } });
    await w.stripe.undoCancel(CS, SLUG).catch(() => {});
    await w.stripe.pastDueSecret(CS, SLUG).catch(() => {});
    for (const c of w.calls) {
      expect(c.path).not.toMatch(/\/(pay|finalize)$/);
      expect(c.body).not.toContain("auto_advance=true");
    }
  });
  it("an upstream failure message carries no key", async () => {
    const w = world({ routes: { "GET /v1/checkout/sessions/cs_test_embedded1": () => json({ error: { code: "api_error" } }, 500) } });
    const err = await w.stripe.owns(CS, SLUG).catch((e) => e as Error);
    expect(String((err as Error).message)).not.toContain(KEY);
  });
});

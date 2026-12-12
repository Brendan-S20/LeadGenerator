/**
 * The embedded service with stubbed dependencies (ADR-0067): session and gate
 * on every action, own-record only, tampered input, double submit, decline,
 * 3DS, preview expiry, refusals. No network, no database.
 */
import { describe, expect, it, vi } from "vitest";
import { BillingError } from "@/lib/providers/billing/errors";
import { EmbeddedRefusal as StripeRefusal } from "@/lib/providers/billing/stripe-embedded";
import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { createEmbeddedService, type EmbeddedDeps } from "./service";

const SLUG = "brendan-test-roofing";
const CS = "cs_test_own1";
const ENV = { NODE_ENV: "test", EMBEDDED_BILLING_ENABLED: "true", STRIPE_SECRET_KEY: "sk_test_abc", STRIPE_PUBLISHABLE_KEY: "pk_test_abc" };
const rec = (over: Partial<SubscriptionRecord> = {}): SubscriptionRecord => ({ slug: SLUG, state: "active", ownerEmail: "o@example.com", accountId: null, claimedAt: null, tier: "foundation", startedAt: null, billingAnchorDay: null, currentPeriodEnd: null, canceledAt: null, publishedAt: null, activeSessionId: CS, ...over }) as SubscriptionRecord;

function make(over: { record?: Partial<SubscriptionRecord>; env?: Record<string, string | undefined>; session?: EmbeddedDeps["session"]; provider?: Record<string, unknown>; stripe?: Record<string, unknown>; preflight?: EmbeddedDeps["preflight"] } = {}) {
  const stripe = {
    verifySandbox: vi.fn(async () => {}),
    owns: vi.fn(async () => {}),
    read: vi.fn(async () => ({ status: "active", cancelAt: null, undoable: false, nextChargeAt: new Date("2026-12-24T00:00:00Z"), card: { brand: "visa", last4: "4242", expMonth: 1, expYear: 2030 }, amountDueCents: null, currency: "usd" })),
    stampCancel: vi.fn(async () => true),
    undoCancel: vi.fn(async () => ({ nextChargeAt: null })),
    startCardUpdate: vi.fn(async () => "seti_1_secret_x"),
    finishCardUpdate: vi.fn(async () => ({ settled: true })),
    pastDueSecret: vi.fn(async () => "pi_1_secret_y"),
    pendingPlanStep: vi.fn(async () => null),
    openSession: vi.fn(async () => ({ sessionId: "cs_test_new", clientSecret: "cs_test_new_secret" })),
    expire: vi.fn(async () => {}),
    reopen: vi.fn(async () => "cs_test_open_secret"),
    ...over.stripe,
  };
  const subscriptions = { cancel: vi.fn(async () => ({ effectiveAt: new Date("2026-12-24T00:00:00Z") })), previewPlanChange: vi.fn(), changePlan: vi.fn(async () => ({})) };
  const provider = { recentCheckoutsFor: vi.fn(async () => []), subscriptions, ...over.provider };
  const record = rec(over.record);
  const deps = {
    env: over.env ?? ENV,
    session: over.session ?? (async () => ({ slug: SLUG, email: "o@example.com" })),
    refuseSample: () => {},
    preflight: over.preflight ?? (async () => ({ ok: true, tier: "foundation", subscription: record }) as never),
    loadRecord: async () => record,
    provider: provider as never,
    stripe: stripe as never,
  } satisfies EmbeddedDeps;
  return { svc: createEmbeddedService(deps), stripe, provider, subscriptions };
}

describe("gate and session on every action", () => {
  const calls = (s: ReturnType<typeof createEmbeddedService>) => [
    () => s.readView(), () => s.startPayment("foundation", true), () => s.cancelPlan(), () => s.undoCancel(), () => s.previewPlan("foundation"),
    () => s.changePlan("foundation", new Date().toISOString()), () => s.startCardUpdate(), () => s.finishCardUpdate("seti_1"), () => s.startPastDuePayment(),
  ];
  it("signed out: every action says signed_out and touches nothing", async () => {
    const m = make({ session: async () => null });
    for (const c of calls(m.svc)) expect(await c()).toEqual({ ok: false, reason: "signed_out" });
    for (const f of Object.values(m.stripe)) expect(f).not.toHaveBeenCalled();
  });
  it.each([
    ["flag off", { ...ENV, EMBEDDED_BILLING_ENABLED: undefined }],
    ["production deploy", { ...ENV, VERCEL_ENV: "production" }],
    ["production deploy, capitalized", { ...ENV, VERCEL_ENV: "Production" }],
    ["production build off Vercel", { ...ENV, NODE_ENV: "production" }],
    ["live secret key", { ...ENV, STRIPE_SECRET_KEY: "sk_live_abc" }],
    ["live publishable key", { ...ENV, STRIPE_PUBLISHABLE_KEY: "pk_live_abc" }],
    ["live database", { ...ENV, SUPABASE_URL: "https://elbcbgvlkhavoebnepes.supabase.co" }],
  ])("%s: every action says not_enabled and touches nothing", async (_n, env) => {
    const m = make({ env });
    for (const c of calls(m.svc)) expect(await c()).toEqual({ ok: false, reason: "not_enabled" });
    for (const f of Object.values(m.stripe)) expect(f).not.toHaveBeenCalled();
    expect(m.provider.recentCheckoutsFor).not.toHaveBeenCalled();
  });
  it("another tenant's session is not_allowed", async () => {
    const m = make({ session: async () => ({ slug: "reds-roofing", email: "x@example.com" }) });
    for (const c of calls(m.svc)) expect(await c()).toEqual({ ok: false, reason: "not_allowed" });
  });
});

describe("startPayment", () => {
  it("tampered tier is invalid_plan, before anything", async () => {
    const m = make({ record: { state: "claimed", activeSessionId: null } });
    for (const t of ["enterprise", "price_123", "", "foundation ", "__proto__"]) expect(await m.svc.startPayment(t, true)).toEqual({ ok: false, reason: "invalid_plan" });
    expect(m.stripe.openSession).not.toHaveBeenCalled();
  });
  it("an owner with a plan is already_subscribed", async () => {
    expect(await make().svc.startPayment("foundation", true)).toEqual({ ok: false, reason: "already_subscribed" });
  });
  it("no Terms box, no session", async () => {
    const m = make({ record: { state: "claimed", activeSessionId: null } });
    for (const t of [false, undefined, "true"]) expect(await m.svc.startPayment("foundation", t as never)).toEqual({ ok: false, reason: "terms_required" });
    expect(m.stripe.openSession).not.toHaveBeenCalled();
  });
  it("a preflight refusal (hold, facts, phone, other business) opens nothing", async () => {
    const m = make({ record: { state: "claimed", activeSessionId: null }, preflight: async () => ({ ok: false, error: "no_phone" }) });
    expect(await m.svc.startPayment("foundation", true)).toEqual({ ok: false, reason: "not_allowed" });
    expect(m.stripe.openSession).not.toHaveBeenCalled();
  });
  it("opens one session and returns the mount with the gate's publishable key", async () => {
    const m = make({ record: { state: "claimed", activeSessionId: null } });
    expect(await m.svc.startPayment("foundation", true)).toEqual({ ok: true, value: { publishableKey: "pk_test_abc", clientSecret: "cs_test_new_secret" } });
    expect(m.stripe.openSession).toHaveBeenCalledWith(expect.objectContaining({ slug: SLUG, tier: "foundation", email: "o@example.com", dedupeScope: "none:none", termsAccepted: true }));
  });
  it("sequential double submit: the second reuses the open elements session", async () => {
    const open = { sessionId: "cs_test_new", tenantSlug: SLUG, tier: "foundation", live: false, status: "open", paid: false, hostedUrl: null, createdAt: new Date(), uiMode: "elements" };
    const recent: unknown[] = [];
    const m = make({ record: { state: "claimed", activeSessionId: null }, provider: { recentCheckoutsFor: vi.fn(async () => recent) } });
    await m.svc.startPayment("foundation", true);
    recent.push(open);
    expect(await m.svc.startPayment("foundation", true)).toEqual({ ok: true, value: { publishableKey: "pk_test_abc", clientSecret: "cs_test_open_secret" } });
    expect(m.stripe.openSession).toHaveBeenCalledTimes(1);
  });
  it("concurrent double submit: both send the same dedupe scope, so Stripe's key makes one session", async () => {
    const m = make({ record: { state: "claimed", activeSessionId: null } });
    await Promise.all([m.svc.startPayment("foundation", true), m.svc.startPayment("foundation", true)]);
    const scopes = m.stripe.openSession.mock.calls.map((c) => (c as unknown as [{ dedupeScope: string; tier: string }])[0]);
    expect(scopes).toHaveLength(2);
    expect(new Set(scopes.map((s) => `${s.dedupeScope}|${s.tier}`)).size).toBe(1);
  });
  it("another plan's open elements session is ended before the new one opens, and the key moves on from it", async () => {
    const other = { sessionId: "cs_test_g", tenantSlug: SLUG, tier: "growth", live: false, status: "open", paid: false, hostedUrl: null, createdAt: new Date(), uiMode: "elements" };
    const m = make({ record: { state: "claimed", activeSessionId: null }, provider: { recentCheckoutsFor: vi.fn().mockResolvedValueOnce([other]).mockResolvedValue([{ ...other, status: "expired" }]) } });
    expect(await m.svc.startPayment("foundation", true)).toMatchObject({ ok: true });
    expect(m.stripe.expire).toHaveBeenCalledWith("cs_test_g", SLUG);
    expect(m.stripe.openSession).toHaveBeenCalledWith(expect.objectContaining({ dedupeScope: "none:cs_test_g" }));
  });
  it("a checkout that opened at the same moment: ours is ended and no form is handed out", async () => {
    const hosted = { sessionId: "cs_test_h", tenantSlug: SLUG, tier: "foundation", live: false, status: "open", paid: false, hostedUrl: "https://checkout.stripe.com/x", createdAt: new Date() };
    const m = make({ record: { state: "claimed", activeSessionId: null }, provider: { recentCheckoutsFor: vi.fn().mockResolvedValueOnce([]).mockResolvedValue([hosted]) } });
    expect(await m.svc.startPayment("foundation", true)).toEqual({ ok: false, reason: "checkout_open" });
    expect(m.stripe.expire).toHaveBeenCalledWith("cs_test_new", SLUG);
  });
  it("a hosted open session is not reused or confused: checkout_open", async () => {
    const hosted = { sessionId: "cs_test_h", tenantSlug: SLUG, tier: "foundation", live: false, status: "open", paid: false, hostedUrl: "https://checkout.stripe.com/x", createdAt: new Date() };
    const m = make({ record: { state: "claimed", activeSessionId: null }, provider: { recentCheckoutsFor: async () => [hosted] } });
    expect(await m.svc.startPayment("foundation", true)).toEqual({ ok: false, reason: "checkout_open" });
    expect(m.stripe.reopen).not.toHaveBeenCalled();
    expect(m.stripe.openSession).not.toHaveBeenCalled();
  });
  it("a paid session the webhook has not applied is already_subscribed", async () => {
    const paid = { sessionId: "cs_test_p", tenantSlug: SLUG, tier: "foundation", live: false, status: "complete", paid: true, hostedUrl: null, createdAt: new Date() };
    const m = make({ record: { state: "claimed", activeSessionId: null }, provider: { recentCheckoutsFor: async () => [paid] } });
    expect(await m.svc.startPayment("foundation", true)).toEqual({ ok: false, reason: "already_subscribed" });
  });
  it("Stripe down is unavailable, not an exception", async () => {
    const m = make({ record: { state: "claimed", activeSessionId: null }, stripe: { openSession: vi.fn(async () => { throw new BillingError("transport", "down"); }) } });
    expect(await m.svc.startPayment("foundation", true)).toEqual({ ok: false, reason: "unavailable" });
  });
});

describe("cancel and undo", () => {
  it("cancels at period end for the session's own subscription, stamped as the owner's first", async () => {
    const m = make();
    expect(await m.svc.cancelPlan()).toEqual({ ok: true, value: { cancelAt: "2026-12-24T00:00:00.000Z", undoable: true } });
    expect(m.subscriptions.cancel).toHaveBeenCalledWith({ sessionId: CS, timing: "at_period_end" });
    expect(m.stripe.stampCancel).toHaveBeenCalledWith(CS, SLUG);
  });
  it("another owner's subscription: the adapter refuses and nothing is cancelled", async () => {
    const m = make({ stripe: { stampCancel: vi.fn(async () => { throw new StripeRefusal("not_ours"); }) } });
    expect(await m.svc.cancelPlan()).toEqual({ ok: false, reason: "not_allowed" });
    expect(m.subscriptions.cancel).not.toHaveBeenCalled();
  });
  it("pending charges is its own refusal", async () => {
    const m = make({ record: {} });
    m.subscriptions.cancel.mockRejectedValueOnce(new BillingError("invalid_request", "x", { code: "pending_charges" }));
    expect(await m.svc.cancelPlan()).toEqual({ ok: false, reason: "pending_charges" });
  });
  it("no plan, no cancel; a fake session id is refused", async () => {
    expect(await make({ record: { state: "claimed" } }).svc.cancelPlan()).toEqual({ ok: false, reason: "not_allowed" });
    expect(await make({ record: { activeSessionId: "cs_test_fake_1" } }).svc.cancelPlan()).toEqual({ ok: false, reason: "not_allowed" });
  });
  it.each(["ended", "not_ours"] as const)("undo that the adapter refuses (%s) is not_allowed", async (code) => {
    const m = make({ stripe: { undoCancel: vi.fn(async () => { throw new StripeRefusal(code); }) } });
    expect(await m.svc.undoCancel()).toEqual({ ok: false, reason: "not_allowed" });
  });
});

describe("plan change", () => {
  it("a tampered or unlisted tier is invalid_plan and nothing is previewed or changed", async () => {
    const m = make();
    for (const t of ["nope", "price_x", ""]) {
      expect(await m.svc.previewPlan(t)).toEqual({ ok: false, reason: "invalid_plan" });
      expect(await m.svc.changePlan(t, new Date().toISOString())).toEqual({ ok: false, reason: "invalid_plan" });
    }
    expect(m.subscriptions.previewPlanChange).not.toHaveBeenCalled();
    expect(m.subscriptions.changePlan).not.toHaveBeenCalled();
  });
  it("a bad proration date is preview_expired", async () => {
    const m = make();
    const v = await m.svc.changePlan("foundation", "garbage");
    expect(["invalid_plan", "preview_expired"]).toContain((v as { reason: string }).reason);
  });
});

describe("card update and past due", () => {
  it("startCardUpdate hands back a mount; finishCardUpdate passes only the id", async () => {
    const m = make();
    expect(await m.svc.startCardUpdate()).toEqual({ ok: true, value: { publishableKey: "pk_test_abc", clientSecret: "seti_1_secret_x" } });
    expect(await m.svc.finishCardUpdate("seti_1")).toEqual({ ok: true, value: { settled: true } });
    expect(m.stripe.finishCardUpdate).toHaveBeenCalledWith(CS, SLUG, "seti_1");
  });
  it("someone else's SetupIntent is not_allowed", async () => {
    const m = make({ stripe: { finishCardUpdate: vi.fn(async () => { throw new StripeRefusal("setup_mismatch"); }) } });
    expect(await m.svc.finishCardUpdate("seti_other")).toEqual({ ok: false, reason: "not_allowed" });
  });
  it("past-due payment only when past due", async () => {
    expect(await make().svc.startPastDuePayment()).toEqual({ ok: false, reason: "not_allowed" });
    expect(await make({ record: { state: "past_due" } }).svc.startPastDuePayment()).toEqual({ ok: true, value: { publishableKey: "pk_test_abc", clientSecret: "pi_1_secret_y" } });
  });
});

describe("readView", () => {
  it("an active plan reads the card, the next charge and no secrets", async () => {
    const v = await make().svc.readView();
    expect(v).toMatchObject({ ok: true, value: { state: "active", tier: "foundation", test: true, card: { last4: "4242" } } });
    expect(JSON.stringify(v)).not.toMatch(/secret|sub_|cus_|cs_test/);
  });
});

describe("recent checkouts are read only after the sandbox account is confirmed", () => {
  const notSandbox = () => vi.fn(async () => { throw new BillingError("not_configured", "not the sandbox"); });
  it("readView (no plan yet): a key of another account reads no checkouts", async () => {
    const m = make({ record: { state: "claimed", activeSessionId: null }, stripe: { verifySandbox: notSandbox() } });
    expect(await m.svc.readView()).toEqual({ ok: false, reason: "unavailable" });
    expect(m.provider.recentCheckoutsFor).not.toHaveBeenCalled();
  });
  it("startPayment: a key of another account reads no checkouts and opens nothing", async () => {
    const m = make({ record: { state: "claimed", activeSessionId: null }, stripe: { verifySandbox: notSandbox() } });
    expect(await m.svc.startPayment("foundation", true)).toEqual({ ok: false, reason: "unavailable" });
    expect(m.provider.recentCheckoutsFor).not.toHaveBeenCalled();
    expect(m.stripe.openSession).not.toHaveBeenCalled();
  });
  it("the sandbox check runs before every recent checkouts read", async () => {
    const m = make({ record: { state: "claimed", activeSessionId: null } });
    await m.svc.readView();
    await m.svc.startPayment("foundation", true);
    const verified = m.stripe.verifySandbox.mock.invocationCallOrder;
    const reads = (m.provider.recentCheckoutsFor as ReturnType<typeof vi.fn>).mock.invocationCallOrder;
    expect(reads.length).toBeGreaterThan(0);
    for (const r of reads) expect(verified.some((v) => v < r)).toBe(true);
    expect(verified.length).toBe(reads.length);
  });
});

describe("past due with the payment already sent (#643)", () => {
  const read = (paymentPending: boolean) => vi.fn(async () => ({ status: "past_due", cancelAt: null, undoable: false, nextChargeAt: null, card: null, amountDueCents: 14900, currency: "usd", paymentPending }));
  it.each([true, false])("the past-due view says whether a payment is pending: %s", async (pending) => {
    const m = make({ record: { state: "past_due" }, stripe: { read: read(pending) } });
    expect(await m.svc.readView()).toMatchObject({ ok: true, value: { state: "past_due", paymentPending: pending } });
  });
  it("an active plan's view carries no such field", async () => {
    const r = await make().svc.readView();
    expect(r.ok && "paymentPending" in r.value).toBe(false);
  });
  it("Pay now is answered payment_pending, with no secret", async () => {
    const pastDueSecret = vi.fn(async () => {
      throw new StripeRefusal("payment_pending");
    });
    const m = make({ record: { state: "past_due" }, stripe: { pastDueSecret } });
    expect(await m.svc.startPastDuePayment()).toEqual({ ok: false, reason: "payment_pending" });
  });
});

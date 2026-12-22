import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { INDEXABLE_HEADER, middleware } from "@/middleware";
import { stripeSignatureHeader } from "@/lib/providers/billing";
import { clearPublishedCache } from "@/lib/domains/published";
import { mintPreviewToken, PREVIEW_QUERY_PARAM } from "@/app/_lib/preview-token";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { getOrCreateAccount } from "@/app/_lib/accounts/store";
import { confirmFacts, loadFactsGate } from "@/app/_lib/accounts/fact-confirm";
import { submitIntake } from "@/app/_lib/intake/submit";
import { postgresIntakeStore } from "@/app/_lib/intake/store";
import { createProspectFromIntake, defaultIntakeProspectDeps } from "@/app/_lib/ops/intake-prospect";
import { requestSite } from "@/app/_lib/sites/generate";
import { loadProspect, saveProspect } from "@/app/_lib/sites/store";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SitePage } from "@/lib/schemas/site";
import { runQaGate } from "@/lib/pipeline/qa";
import { ownerTodosFrom } from "@/lib/pipeline/owner-todos";
import { loadSubscription, overwriteSubscription, saveSubscription } from "@/app/_lib/billing/store";
import { confirmReview } from "./review";
import { publishSite } from "./publish";
import { publishStore } from "./store";
import { VANDENBERG, ownerSuppliedProof, useFixtureModels, vandenbergFacts } from "./testing";
import { POST as stripeWebhook } from "@/app/api/billing/stripe/route";
import { GET as siteRoute } from "@/app/site/[[...path]]/route";
import { SURFACE_HEADER } from "@/app/_lib/leads/contract";
import { defaultEligibilityDeps, leadFormState } from "@/app/_lib/leads/eligibility";
import { LEAD_CAPTURE_LIVE, PUBLIC_SITES_INDEXABLE } from "@/app/control/_components/launch-flags";

/**
 * The whole Foundation journey in one place, on scratch Postgres (issues #41,
 * #42, #259; goal: the first ten paying Foundation customers). Every step
 * runs the real code against the real schema: nothing is mocked but the
 * model (the committed fixture replay), Stripe's HTTP API (scripted, no
 * request leaves the process) and the clock-free secrets below. No live key,
 * no hosted project, no product flag changed.
 *
 *   1. /start submit, then the ops step that makes the tenant from it
 *   2. generation on the fixture replay, QA gate, preview waivers as owner to-dos
 *   3. the tenant subdomain stays behind the share-token gate
 *   4. signed checkout.session.completed + invoice.paid activate the plan, no publish
 *   5. owner fact confirmation, the review, publishSite: live and published_at set
 *   6. served publicly with no token; robots and the lead surface as main has them
 *   7. a signed customer.subscription.deleted unpublishes it
 *
 * Refusals asserted on the way: no phone-free/unconfirmed publish, a test-mode
 * plan, no review, a stale review. See the notes at the three places the
 * journey needs a seam the product does not give a test.
 */

// The stub model replays the vandenberg-roofing fixture's pages under this tenant. The real fixture-copy guard
// (publish/fixture-copy.ts, issue #439) exists to refuse exactly that, and it does, which this test asserts first.
// To let the rest of the journey run on the replay, the guard's corpus then leaves out that one fixture; every
// other fixture stays in it, and every other publish gate is the real one.
const corpusGate = vi.hoisted(() => ({ exemptReplaySource: false }));
vi.mock("./fixture-copy", async (importActual) => {
  const actual = await importActual<typeof import("./fixture-copy")>();
  return {
    ...actual,
    fixtureCopyCheck: (slug: string, pages: Readonly<Record<string, string>>, facts: Parameters<typeof actual.fixtureCopyCheck>[2]) => {
      if (!corpusGate.exemptReplaySource) return actual.fixtureCopyCheck(slug, pages, facts);
      const { "vandenberg-roofing": _replaySource, ...rest } = actual.FIXTURE_CORPUS.fixtures;
      return actual.fixtureCopyCheck(slug, pages, facts, { ...actual.FIXTURE_CORPUS, fixtures: rest });
    },
  };
});

const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "postgres";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

const config = requireScratchOrAnnounceSkip("publish/foundation-journey.pg.test.ts");

const SLUG = "alpha-roofing";
const HOST = `${SLUG}.customerready.app`;
const OWNER = "owner@alpha.example";
const WEBHOOK_SECRET = "whsec_test_foundation_journey_secret";
const SHARE_SECRET = "foundation-journey-share-secret-0123456789abcdef";
const PRICE = "price_1TESTfoundation149";
const SUB = "sub_1TESTjourney";
const SESSION = "cs_test_journey1";
const LIVE_SUB = "sub_1LIVEjourney";
const ENV_KEYS = ["STRIPE_WEBHOOK_SECRET", "STRIPE_SECRET_KEY", "STRIPE_PRICE_FOUNDATION", "BILLING_LIVE_ENABLED", "PREVIEW_SHARE_SECRET", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"] as const;

const nowSeconds = () => Math.floor(Date.now() / 1000);

/** The /start form as a browser posts it. A real person's name, mail and number are never used: all made up. */
function intakeForm(extra: Record<string, string> = {}): FormData {
  const form = new FormData();
  const fields: Record<string, string> = {
    businessName: "Alpha Roofing",
    trade: "roofing",
    website: "",
    ownerName: "TEST Owner",
    email: OWNER,
    phone: "(313) 884-0142",
    city: "Grosse Pointe Woods",
    state: "MI",
    towns: "Grosse Pointe\nSt. Clair Shores",
    services: "Roof replacement\nRoof repair",
    hours: "",
    license: "2102 100000",
    notes: "",
    street: "19340 Mack Ave",
    consent: "on",
    ...extra,
  };
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return form;
}

const stripeEvent = (id: string, type: string, object: Record<string, unknown>, livemode = false) => ({ id, object: "event", type, livemode, created: nowSeconds(), data: { object: { ...object, livemode } } });

/** A delivery as Stripe would make it: the body, signed now with the endpoint's secret. */
function delivery(event: unknown): NextRequest {
  const body = JSON.stringify(event);
  return new NextRequest(new URL("https://customerready.app/api/billing/stripe"), {
    method: "POST",
    headers: { "content-type": "application/json", "stripe-signature": stripeSignatureHeader(body, WEBHOOK_SECRET, nowSeconds()) },
    body,
  });
}

const checkoutCompleted = () =>
  stripeEvent("evt_test_journey_checkout", "checkout.session.completed", {
    id: SESSION,
    object: "checkout.session",
    mode: "subscription",
    status: "complete",
    payment_status: "paid",
    client_reference_id: SLUG,
    metadata: { slug: SLUG, tier: "foundation" },
    subscription: SUB,
  });

const invoicePaid = () => stripeEvent("evt_test_journey_paid", "invoice.paid", { id: "in_1TESTjourney", object: "invoice" });

/** Live mode, for the one step a test-mode plan can never take: serving and cancelling a public site. */
const liveSubscriptionDeleted = () =>
  stripeEvent(
    "evt_live_journey_deleted",
    "customer.subscription.deleted",
    { id: LIVE_SUB, object: "subscription", status: "canceled", ended_at: nowSeconds() - 5, canceled_at: nowSeconds() - 5, metadata: { slug: SLUG, tier: "foundation" } },
    true,
  );

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Stripe's API, scripted: only the reads the webhook handler makes for these events. */
function scriptedStripe(url: URL): Response {
  const sub = url.searchParams.get("subscription");
  if (url.pathname === "/v1/checkout/sessions" && sub === SUB) {
    return json({ object: "list", data: [{ id: SESSION, object: "checkout.session", livemode: false, client_reference_id: SLUG }], has_more: false });
  }
  if (url.pathname === "/v1/checkout/sessions" && sub === LIVE_SUB) {
    return json({ object: "list", data: [{ id: "cs_live_journey1", object: "checkout.session", livemode: true, client_reference_id: SLUG }], has_more: false });
  }
  if (url.pathname === "/v1/checkout/sessions/cs_live_journey1/line_items") return json({ object: "list", data: [{ id: "li_2", object: "item", price: { id: PRICE } }], has_more: false });
  if (url.pathname === `/v1/checkout/sessions/${SESSION}/line_items`) return json({ object: "list", data: [{ id: "li_1", object: "item", price: { id: PRICE } }], has_more: false });
  if (url.pathname === "/v1/invoices/in_1TESTjourney") {
    return json({
      id: "in_1TESTjourney",
      object: "invoice",
      livemode: false,
      status: "paid",
      amount_paid: 14900,
      currency: "usd",
      billing_reason: "subscription_create",
      status_transitions: { paid_at: nowSeconds() },
      parent: { subscription_details: { subscription: SUB } },
      lines: { data: [{ parent: { type: "subscription_item_details" }, pricing: { price_details: { price: PRICE } } }], has_more: false },
    });
  }
  return json({ error: { type: "invalid_request_error", code: "resource_missing" } }, 404);
}

function tenantRequest(path: string, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(new URL(`https://${HOST}${path}`), { headers: new Headers({ host: HOST, ...headers }) });
}

/** What the middleware forwards to the renderer, then the renderer's own answer for it. */
async function serve(path: string, headers: Record<string, string> = {}): Promise<{ gate: Response; page: Response | null; html: string }> {
  const gate = await middleware(tenantRequest(path, headers));
  const rewrite = gate.headers.get("x-middleware-rewrite");
  if (gate.status !== 200 || rewrite === null) return { gate, page: null, html: "" };
  const forwarded: Record<string, string> = { host: HOST, "x-northlight-slug": SLUG };
  for (const [name, value] of gate.headers) if (name.startsWith("x-middleware-request-")) forwarded[name.slice("x-middleware-request-".length)] = value;
  const url = new URL(rewrite);
  const segments = url.pathname.replace(/^\/site\/?/, "").split("/").filter(Boolean);
  const page = await siteRoute(new NextRequest(new URL(`https://${HOST}${path}`), { headers: new Headers(forwarded) }), { params: Promise.resolve({ path: segments.length ? segments : undefined }) });
  return { gate, page, html: await page.text() };
}

describe.skipIf(!config)("the Foundation journey on scratch Postgres", () => {
  const stack = useScratchStack(config);
  const saved: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};
  let real: typeof fetch;

  beforeEach(() => {
    for (const key of ENV_KEYS) saved[key] = process.env[key];
    const s = stack();
    process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
    process.env.STRIPE_SECRET_KEY = "sk_test_51FAKEkeyForTestsOnly0123456789";
    process.env.STRIPE_PRICE_FOUNDATION = PRICE;
    process.env.PREVIEW_SHARE_SECRET = SHARE_SECRET;
    delete process.env.BILLING_LIVE_ENABLED;
    // The edge lookup (`resolve_published_tenant`) reads these two; the scratch PostgREST answers it over loopback.
    process.env.SUPABASE_URL = s.restEnv.SUPABASE_URL.replace(/^http:/, "https:");
    process.env.SUPABASE_SERVICE_ROLE_KEY = s.restEnv.SUPABASE_SERVICE_ROLE_KEY;
    real = globalThis.fetch;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
        if (url.hostname === "api.stripe.com") return scriptedStripe(url);
        if (url.hostname === "127.0.0.1" || url.protocol === "https:" && url.pathname.startsWith("/rest/v1/")) {
          return real(String(input instanceof Request ? input.url : input).replace(/^https:/, "http:"), init);
        }
        throw new Error(`unexpected network call to ${url.hostname}`);
      }),
    );
    clearPublishedCache();
    useFixtureModels();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    clearPublishedCache();
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  it("runs /start to a paid, published, public and then unpublished Foundation site", { timeout: 240_000 }, async () => {
    const s: ScratchStack = stack();
    const at = new Date("2026-12-21T15:00:00.000Z");
    const tenantRow = async () => (await s.sql<{ id: string; status: string; published_at: string | null; intake_request_id: string | null; vertical: string | null }>(`select id, status, published_at, intake_request_id, vertical from tenants where slug = '${SLUG}'`))[0];

    // ---- 1. Intake submit, then the ops step that makes the tenant -------------------------------------------
    // The honeypot first: a filled fax_number is "sent" to the visitor and stores nothing.
    const throttle = async () => ({ ok: true as const });
    expect(await submitIntake(intakeForm({ fax_number: "555-0100" }), { store: postgresIntakeStore(() => s.db), throttle, client: "203.0.113.9", now: at })).toEqual({ status: "sent" });
    expect(await s.sql(`select 1 from trade_intake_requests`)).toEqual([]);

    expect(await submitIntake(intakeForm(), { store: postgresIntakeStore(() => s.db), throttle, client: "203.0.113.9", now: at })).toEqual({ status: "sent" });
    const [intake] = await s.sql<{ id: string; business_name: string; trade: string }>(`select id, business_name, trade from trade_intake_requests`);
    expect(intake).toMatchObject({ business_name: "Alpha Roofing", trade: "roofing" });
    // The submit alone makes no tenant: an operator turns the request into a prospect.
    expect(await tenantRow()).toBeUndefined();

    const made = await createProspectFromIntake(intake!.id, { ...defaultIntakeProspectDeps(), reader: { listForOps: async () => (await import("@/app/_lib/ops/intake")).postgresIntakeReader(() => s.db).listForOps() } as never });
    expect(made).toEqual({ kind: "created", slug: SLUG, pack: "trades_replacement" });
    expect(await tenantRow()).toMatchObject({ status: "preview", published_at: null, intake_request_id: intake!.id, vertical: "trades_replacement" });
    expect((await loadProspect(SLUG))?.facts.displayName).toBe("Alpha Roofing");

    // ---- 2. Generation on the fixture replay, QA gate, preview waivers as owner to-dos ------------------------
    // The replay's pages are Vandenberg Roofing's, so the record that generates is the fixture's own facts and
    // owner-supplied proof, kept under this tenant's slug (as route.publish.test.ts does). The replay carries
    // pricing and gallery sections, so a record without that data cannot back them; the waiver is therefore
    // shown on the generated home page below, with those two sections left out as the planner leaves them.
    const full = vandenbergFacts();
    await saveProspect({ slug: SLUG, facts: { ...full, tenantId: (await loadProspect(SLUG))!.facts.tenantId }, proof: ownerSuppliedProof(), vertical: "trades_replacement", intakeRequestId: intake!.id });
    const generated = await requestSite(SLUG, { timeoutMs: 120_000, stockPort: null, ownerPhotos: null, keepAlive: () => undefined });
    if (generated.status !== "ready") throw new Error(`generation did not finish: ${JSON.stringify(generated).slice(0, 500)}`);
    expect(generated.generation.qa.passed).toBe(true);
    expect(generated.generation.qa.findings.filter((f) => f.severity === "blocker")).toEqual([]);
    const { priceRanges: _p, gallery: _g, priceDrivers: _d, ...publicOnly } = full;
    const homeJson = SitePage.parse(JSON.parse(readFileSync(join(VANDENBERG, "pages", "home.json"), "utf8")));
    const waiverPage = SitePage.parse({ ...homeJson, sections: homeJson.sections.filter((x) => x.kind !== "gallery" && x.kind !== "pricing") });
    const waived = runQaGate([waiverPage], publicOnly as typeof full, "trades_replacement", undefined, "preview").findings;
    expect(ownerTodosFrom(waived).map((t) => t.field).sort()).toEqual(["gallery", "priceRanges"]);
    expect(Object.keys(generated.pages).length).toBeGreaterThan(1);
    expect((await tenantRow())?.status).toBe("preview");

    // ---- 3. The subdomain stays behind the share-token gate -------------------------------------------------
    const refused = await serve("/");
    expect(refused.gate.status).toBe(404);
    expect(refused.gate.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(refused.gate.headers.get("x-middleware-rewrite")).toBeNull();
    const token = await mintPreviewToken(SLUG);
    const preview = await serve(`/?${PREVIEW_QUERY_PARAM}=${encodeURIComponent(token)}`);
    // A valid token is a redirect that sets the cookie and drops the token from the URL; follow it with the cookie.
    expect([200, 307]).toContain(preview.gate.status);
    const cookie = preview.gate.headers.get("set-cookie")?.split(";")[0];
    expect(cookie).toMatch(/^nl_preview=/);
    const viaCookie = await serve("/", { cookie: cookie! });
    expect(viaCookie.gate.status).toBe(200);
    expect(viaCookie.gate.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(viaCookie.page?.status).toBe(200);
    expect(viaCookie.html).toContain("CustomerReady Preview");
    expect(viaCookie.page?.headers.get("x-robots-tag")).toBe("noindex, nofollow");

    // ---- 4. Signed test-mode checkout + invoice.paid activate the plan, and publish nothing ------------------
    const account = await getOrCreateAccount(OWNER);
    await overwriteSubscription({ ...(await loadSubscription(SLUG)), state: "claimed", ownerEmail: account.email, accountId: account.id, claimedAt: at.toISOString() });
    expect((await stripeWebhook(delivery(checkoutCompleted()))).status).toBe(200);
    expect((await stripeWebhook(delivery(invoicePaid()))).status).toBe(200);
    const activated = await loadSubscription(SLUG);
    expect(activated).toMatchObject({ state: "active", tier: "foundation", live: false, activeSessionId: SESSION });
    // A test-mode first invoice (billing_reason subscription_create) is dedupe-only: it is recorded as handled but
    // adds no receipt of its own (billing/webhook.ts applyInvoicePaid), so the checkout receipt is the only one.
    expect(activated.receipts.map((r) => r.type)).toEqual(["checkout.completed"]);
    expect(activated.processedEventKeys.some((k) => k.startsWith("invoice.paid:in_1TESTjourney"))).toBe(true);
    expect(await tenantRow()).toMatchObject({ status: "preview", published_at: null });
    // A tampered body is refused and moves nothing.
    const forged = JSON.stringify(checkoutCompleted()).replace("foundation", "growth");
    const bad = new NextRequest(new URL("https://customerready.app/api/billing/stripe"), { method: "POST", headers: { "stripe-signature": stripeSignatureHeader("{}", WEBHOOK_SECRET, nowSeconds()) }, body: forged });
    expect((await stripeWebhook(bad)).status).toBe(400);
    expect((await loadSubscription(SLUG)).tier).toBe("foundation");
    // Paid is not published: the public host still answers the gate.
    expect((await serve("/")).gate.status).toBe(404);

    // ---- 5. Facts, review, publish --------------------------------------------------------------------------
    const publishDeps = { now: () => at, pause: async () => null } as const; // pause: the provider's own read has no scripted answer here
    const store = publishStore();
    // The plan is a test-mode plan: nothing publishes on it while PUBLISH_TEST_MODE_ALLOWED is false.
    expect(await publishSite(SLUG, `owner:${account.id}`, publishDeps)).toMatchObject({ ok: false, reason: "test_mode" });
    // NOTE (seam 1): a test-mode plan can never go public on main, by design. A live-mode checkout is the only
    // way to `live: true`; its receipt email needs a real sender, which a scratch run has none of. The record is
    // moved to live exactly as billing.pg.test.ts does, with a direct store write, and everything after runs real.
    await saveSubscription({ ...activated, live: true }, undefined, activated);
    expect((await loadSubscription(SLUG)).live).toBe(true);

    // Refused: the owner has not confirmed the facts.
    expect(await publishSite(SLUG, `owner:${account.id}`, publishDeps)).toMatchObject({ ok: false, reason: "facts_unconfirmed" });
    const gate = await loadFactsGate(SLUG);
    if (gate.kind !== "needs_confirmation") throw new Error(`expected the facts step to wait for the owner, got ${gate.kind}`);
    expect(await confirmFacts(SLUG, { factsVersion: gate.factsVersion, attested: false, accountId: account.id })).toEqual({ ok: false, error: "facts_not_attested" });
    expect(await confirmFacts(SLUG, { factsVersion: gate.factsVersion, attested: true, accountId: account.id })).toEqual({ ok: true });
    expect((await loadFactsGate(SLUG)).kind).toBe("confirmed");

    // Refused: no review on record, then a review of other bytes (stale).
    expect(await publishSite(SLUG, `owner:${account.id}`, publishDeps)).toMatchObject({ ok: false, reason: "review_needed" });
    await store.recordReview(SLUG, { accountId: account.id, ownerEmail: account.email, siteRef: "v0-not-this-one", pagesSha256: "0".repeat(64), paths: ["/"], confirmedAt: new Date(at.getTime() - 60_000) });
    expect(await publishSite(SLUG, `owner:${account.id}`, publishDeps)).toMatchObject({ ok: false, reason: "review_stale" });
    expect((await tenantRow())).toMatchObject({ status: "preview", published_at: null });

    // The owner reviews the pages as they publish; that, and only that, lets the publish through.
    expect(await confirmReview(SLUG, { accountId: account.id, email: account.email }, { now: () => at })).toBe("recorded");
    // The replay's copy is the Vandenberg fixture's: the real guard refuses it, and writes no live state.
    expect(await publishSite(SLUG, `owner:${account.id}`, publishDeps)).toMatchObject({ ok: false, reason: "qa_blocked", rules: ["fixture_copy"] });
    expect(await tenantRow()).toMatchObject({ status: "preview", published_at: null });
    corpusGate.exemptReplaySource = true;
    const outcome = await publishSite(SLUG, `owner:${account.id}`, publishDeps);
    expect(outcome).toMatchObject({ ok: true, publishedAt: at.toISOString() });
    expect(await tenantRow()).toMatchObject({ status: "live", published_at: expect.any(String) });
    expect(new Date((await tenantRow())!.published_at!).toISOString()).toBe(at.toISOString());
    expect(await store.latestEvent(SLUG, "publish")).toMatchObject({ result: "live", actor: `owner:${account.id}` });

    // ---- 6. Served publicly: no token, robots as main has them, the lead surface "public" --------------------
    clearPublishedCache();
    const live = await serve("/");
    expect(live.gate.status).toBe(200);
    expect(live.gate.headers.get(`x-middleware-request-${INDEXABLE_HEADER}`)).toBe("1");
    expect(live.gate.headers.get(`x-middleware-request-${SURFACE_HEADER}`)).toBe("public");
    expect(live.page?.status).toBe(200);
    expect(live.html).not.toContain("CustomerReady Preview");
    // Indexing is its own approval (issue #41, ADR-0055): published is not indexable. On main the global
    // switch is off and no site is approved, so a live site is public and still `noindex`.
    expect(PUBLIC_SITES_INDEXABLE).toBe(false);
    expect(live.page?.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(live.html).toContain('<meta name="robots" content="noindex, nofollow">');
    // The quote form: the capture switch as main has it, then what the public surface decides for this tenant.
    expect(LEAD_CAPTURE_LIVE).toBe(true);
    const leadState = await leadFormState(SLUG, { ...defaultEligibilityDeps("public", { ...process.env, DATA_BACKEND: "postgres" }) });
    // Recorded, not changed: on a scratch run with no sender configured the public surface is inert for this reason.
    expect(leadState).toEqual({ live: false, reason: expect.any(String) });
    console.info(`[foundation-journey] lead form on the public surface: ${JSON.stringify(leadState)}`);

    // ---- 7. customer.subscription.deleted unpublishes ------------------------------------------------------
    // A live-mode cancel for the live record. BILLING_LIVE_ENABLED is set for this one delivery only.
    process.env.BILLING_LIVE_ENABLED = "true";
    await saveSubscription({ ...(await loadSubscription(SLUG)), activeSessionId: "cs_live_journey1" }, undefined, await loadSubscription(SLUG));
    const cancelled = await stripeWebhook(delivery(liveSubscriptionDeleted()));
    delete process.env.BILLING_LIVE_ENABLED;
    expect(cancelled.status).toBe(200);
    expect((await loadSubscription(SLUG)).state).toBe("canceled");
    expect(await tenantRow()).toMatchObject({ status: "offboarding" });
    expect(await store.latestEvent(SLUG, "unpublish")).toMatchObject({ result: "canceled", actor: "billing" });
    clearPublishedCache();
    const gone = await serve("/");
    expect(gone.gate.status).toBe(404);
    expect(gone.gate.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });
});

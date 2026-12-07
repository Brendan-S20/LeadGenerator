import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * Issue #477: one request, clearly marked as a test, from the `/start` form to
 * the hand-off to Stripe checkout, on `brendan-test-roofing` only.
 *
 *   /start form → ops alert → operator creates the prospect and preview link →
 *   owner asks for a sign-in link → signs in → adds the street address →
 *   (operator rebuilds) → confirms the facts → picks Foundation →
 *   /checkout/<session> → Stripe's hosted address.
 *
 * The real actions and routes run in postgres mode. Faked: the database (in
 * memory), mail (written to a temp outbox), Stripe (a script that answers
 * test-mode objects), Next's request context, the funnel counter, and the site
 * build. Any outbound request other than the scripted Stripe throws, so no
 * email, text or charge can happen here.
 *
 * THE SITE IS A STAND-IN. No model runs, so the stored site is replayed from the
 * roofing fixture and reported as built from this request's facts. Not proven
 * here: building a site from a request, a real Stripe test-mode session, real
 * mail delivery, a real database, middleware or browser rendering.
 */

const shared = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "postgres";
  return { previous, outbox: "", cookies: new Map<string, string>(), funnel: [] as string[], builtFrom: null as string | null };
});

vi.mock("next/headers", () => ({
  headers: () => Promise.resolve(new Headers({ host: "localhost:3000", origin: "http://localhost:3000", "x-forwarded-for": "192.0.2.1" })),
  cookies: () =>
    Promise.resolve({
      get: (name: string) => (shared.cookies.has(name) ? { name, value: shared.cookies.get(name) } : undefined),
      set: () => undefined,
      delete: () => undefined,
    }),
}));

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

vi.mock("@/app/_lib/analytics/server", async (original) => ({
  ...(await original<typeof import("@/app/_lib/analytics/server")>()),
  trackFunnelServer: (event: string) => shared.funnel.push(event),
}));

// Stand-in for a site build: no model runs here, so once the "operator" has built,
// the stored site reports the facts digest it would carry.
vi.mock("@/app/_lib/sites/store", async (original) => {
  const actual = await original<typeof import("@/app/_lib/sites/store")>();
  return {
    ...actual,
    readServedSite: async (...args: Parameters<typeof actual.readServedSite>) => {
      const served = await actual.readServedSite(...args);
      return served?.inputs && shared.builtFrom ? { ...served, inputs: { ...served.inputs, factsSha256: shared.builtFrom } } : served;
    },
  };
});

// The one mail seam: every transactional sender in the product comes through here.
vi.mock("@/lib/providers/email/select", async (original) => {
  const { fakeTransactionalEmailProvider } = await import("@/lib/providers/email/fake");
  return {
    ...(await original<typeof import("@/lib/providers/email/select")>()),
    transactionalEmailFromEnv: () => fakeTransactionalEmailProvider({ outbox: { dir: shared.outbox }, logger: () => undefined }),
  };
});

import { INTERNAL_FIELD } from "@/app/_lib/analytics/funnel";
import { setStoreDbForTests } from "@/app/_lib/data-backend";
import { fakeDb } from "@/lib/providers/db";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { requestSite } from "@/app/_lib/sites/generate";
import { intakeReaderFor } from "@/app/_lib/ops/intake";
import { hashOperatorSecret, mintWriteSession, OPS_SESSION_COOKIE, OPS_SESSION_MAX_AGE_SECONDS } from "@/app/_lib/ops/gate";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { inMemoryOpsAccounts, installOpsAccounts } from "@/app/_lib/ops/accounts-db";
import { ACCOUNT_SESSION_COOKIE } from "@/app/_lib/accounts/session";
import { loadSubscription } from "@/app/_lib/billing/store";
import { loadProspect, saveProspect } from "@/app/_lib/sites/store";
import { BusinessFacts } from "@/lib/schemas/site";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";

import { submitStartAction } from "./actions";
import { POST as opsIntakeAct } from "../ops/intake/act/route";
import { requestMagicLinkAction } from "../claim/[slug]/actions";
import { GET as verifySignIn } from "../account/verify/route";
import { chooseTierAction, confirmFactsAction } from "../account/actions";
import AccountPage from "../account/page";
import { saveOwnerAddressAction } from "../account/address-actions";
import { loadFactsGate } from "@/app/_lib/accounts/fact-confirm";
import { factsDigest } from "@/app/_lib/sites/inputs";
import { renderCheckoutPage } from "../checkout/checkout-page";
import { continueToPaymentAction } from "../checkout/actions";

const FIXTURE_DIR = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const SLUG = "brendan-test-roofing";
const NAME = "Brendan Test Roofing";
const OWNER = "owner@brendan-test-roofing.example";
const OPS_TO = "ops@northlight.example";
const PHONE = "6165550142";
const PRICE = "price_1TESTfoundation149";
const SESSION_ID = "cs_test_created1";
const PAY_URL = `https://checkout.stripe.com/c/pay/${SESSION_ID}`;

interface Mail {
  to: string;
  template: string;
  data: Record<string, unknown>;
}

interface StripeCall {
  method: string;
  path: string;
  authorization: string;
  body: URLSearchParams;
}

const stripeCalls: StripeCall[] = [];
const sessions: Record<string, unknown>[] = [];

/** Stripe's test-mode API, as far as this path asks it. Anything else is a failure. */
async function scriptedStripe(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = init?.method ?? "GET";
  if (url.host !== "api.stripe.com") throw new Error(`unexpected outbound request: ${method} ${url.host}`);
  const body = new URLSearchParams(String(init?.body ?? ""));
  stripeCalls.push({ method, path: url.pathname, authorization: new Headers(init?.headers).get("authorization") ?? "", body });
  const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });
  if (url.pathname === "/v1/checkout/sessions" && method === "GET") return json({ object: "list", data: sessions, has_more: false });
  if (url.pathname === "/v1/checkout/sessions" && method === "POST") {
    const session = {
      id: SESSION_ID,
      object: "checkout.session",
      livemode: false,
      mode: "subscription",
      status: "open",
      payment_status: "unpaid",
      url: PAY_URL,
      created: Math.floor(Date.now() / 1000),
      client_reference_id: body.get("client_reference_id"),
      metadata: { slug: body.get("metadata[slug]"), tier: body.get("metadata[tier]") },
    };
    sessions.push(session);
    return json(session);
  }
  const found = sessions.find((s) => url.pathname === `/v1/checkout/sessions/${String(s.id)}`);
  if (found && method === "GET") return json(found);
  throw new Error(`unscripted Stripe request: ${method} ${url.pathname}`);
}

const outbox = (): Mail[] =>
  readdirSync(shared.outbox)
    .sort()
    .map((f) => JSON.parse(readFileSync(join(shared.outbox, f), "utf8")) as Mail);

async function redirectOf(run: () => Promise<unknown>): Promise<string> {
  try {
    const result = await run();
    throw new Error(`expected a redirect, got ${JSON.stringify(result)}`);
  } catch (err) {
    const to = (err as { to?: string }).to;
    if (to === undefined) throw err;
    return to;
  }
}

const formOf = (fields: Record<string, string>): FormData => {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
};

const savedEnv = { ...process.env };
const realFetch = globalThis.fetch;
let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-start-e2e-"));
  shared.outbox = join(dir, "outbox");
  for (const name of ["PROSPECTS", "SITES", "SUBSCRIPTIONS", "FACT_CONFIRM", "CHECKOUT_CONTEXT", "OUTBOX", "INTAKE", "ACCOUNTS"]) {
    process.env[`NORTHLIGHT_${name}_DIR`] = join(dir, name.toLowerCase());
  }
  Object.assign(process.env, {
    PREVIEW_SHARE_SECRET: "p".repeat(40),
    ACCOUNT_MAGIC_LINK_SECRET: "m".repeat(40),
    OPS_TOKEN: "o".repeat(32),
    OPS_SESSION_SIGNING_SECRET: "z".repeat(40),
    OPS_ALERT_TO: OPS_TO,
    EMBEDDED_BILLING_ENABLED: "true",
    STRIPE_SECRET_KEY: "sk_test_51FAKEkeyForTestsOnly0123456789",
    STRIPE_PRICE_FOUNDATION: PRICE,
  });
  setStoreDbForTests(fakeDb());
  globalThis.fetch = scriptedStripe as typeof fetch;
});

afterAll(() => {
  globalThis.fetch = realFetch;
  setStoreDbForTests(null);
  installOpsAccounts(null);
  process.env = { ...savedEnv };
  if (shared.previous === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = shared.previous;
  rmSync(dir, { recursive: true, force: true });
});

describe("a test-marked /start request reaches the checkout hand-off (#477)", () => {
  it("goes from the form to Stripe's hosted address with nothing charged and nothing really sent", async () => {
    // 1. The /start form, carrying the internal-traffic mark.
    const sent = await redirectOf(
      async () => await submitStartAction(
        { status: "idle" } as never,
        formOf({
          [INTERNAL_FIELD]: "1",
          businessName: NAME,
          trade: "roofing",
          ownerName: "TEST Owner",
          email: OWNER,
          phone: PHONE,
          city: "Grand Rapids",
          state: "MI",
          towns: "Wyoming, Kentwood",
          services: "Roof repair, Roof replacement",
          license: "TEST-0000000",
          notes: "TEST request for issue 477. Not a customer.",
          consent: "on",
        }),
      ),
    );
    expect(sent).toContain("/start?sent=1");
    const requests = await intakeReaderFor().listForOps();
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ businessName: NAME, isTest: true });
    expect(shared.funnel).toEqual([]);
    expect(outbox().map((m) => m.to)).toEqual([OPS_TO]);
    const alert = JSON.stringify(outbox()[0]);
    for (const secret of [OWNER, PHONE, "555-0142", "TEST Owner"]) expect(alert).not.toContain(secret);

    // 2. An operator turns the request into a prospect and mints its preview link.
    const accounts = inMemoryOpsAccounts();
    const operator = await accounts.createOperator({ displayName: "TEST Operator", secretScrypt: hashOperatorSecret("river maple nine here") });
    const opsSession = await accounts.insertWriteSession({ operatorId: operator.id, expiresAt: new Date(Date.now() + OPS_SESSION_MAX_AGE_SECONDS * 1000) });
    const opsCookie = (mintWriteSession({ sessionId: opsSession.id, expiresAt: new Date(opsSession.expiresAt) }) as { value: string }).value;
    installOpsAccounts(accounts);
    shared.cookies.set(OPS_SESSION_COOKIE, opsCookie);
    const act = (fields: Record<string, string>) =>
      opsIntakeAct(
        new NextRequest("http://localhost/control/ops/intake/act", {
          method: "POST",
          headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/x-www-form-urlencoded", cookie: `${OPS_SESSION_COOKIE}=${opsCookie}` },
          body: new URLSearchParams({ ...fields, csrf: opsCsrfToken(opsCookie) as string }).toString(),
        }),
      );

    const created = await act({ action: "create_prospect", request: requests[0]!.id });
    expect(created.status).toBe(303);
    expect(created.headers.get("location")).toContain(`/ops/prospects/${SLUG}?intake=created`);
    expect((await loadProspect(SLUG))?.facts.displayName).toBe(NAME);

    const linkPage = await (await act({ action: "preview_link", slug: SLUG })).text();
    const previewToken = new RegExp(`https://${SLUG}\\.[^"?]+/\\?k=([^"&]+)`).exec(linkPage)?.[1];
    expect(previewToken).toBeTruthy();
    expect(outbox()).toHaveLength(1); // making the link mails nobody
    shared.cookies.clear();

    // No claim is possible without a stored site (sale hold). There is no model
    // here, so a stand-in is built from the roofing fixture's own facts, and the
    // request's facts are put back before the owner sees anything.
    const fromRequest = (await loadProspect(SLUG))!;
    const fixtureFacts = BusinessFacts.parse(JSON.parse(readFileSync(join(FIXTURE_DIR, "facts.json"), "utf8")));
    const proofFile = join(FIXTURE_DIR, "proof.json");
    const fixtureProof = parseFixtureProof(readFileSync(proofFile, "utf8"), proofFile);
    await saveProspect({ ...fromRequest, facts: { ...fixtureFacts, tenantId: fromRequest.facts.tenantId }, proof: fixtureProof });
    setProviders({ models: fakeModelProvider(FIXTURE_DIR), places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
    const site = await requestSite(SLUG, { stockPort: null, timeoutMs: 20_000 });
    expect(site.status, JSON.stringify(site).slice(0, 600)).toBe("ready");
    await saveProspect(fromRequest);
    const buildFromFactsOnRecord = async () => {
      shared.builtFrom = factsDigest((await loadProspect(SLUG))!.facts);
    };
    await buildFromFactsOnRecord();

    // 3. The owner asks for a sign-in link from the claim page and follows it.
    const claimed = await redirectOf(async () => await requestMagicLinkAction(SLUG, previewToken!, formOf({ email: OWNER })));
    expect(claimed).toContain("sent=1");
    const signInMail = outbox().filter((m) => m.to === OWNER);
    expect(signInMail.map((m) => m.template)).toEqual(["magic_link"]);
    const verified = await verifySignIn(new NextRequest(String(signInMail[0]!.data.linkUrl)));
    expect(verified.status).toBe(303);
    expect(new URL(verified.headers.get("location")!).pathname).toBe("/account");
    const sessionCookie = /nl_[a-z_]+=([^;]+)/.exec(verified.headers.get("set-cookie") ?? "")?.[1];
    shared.cookies.set(ACCOUNT_SESSION_COOKIE, decodeURIComponent(sessionCookie!));

    // 4. A Michigan roofer is first asked for the street on their license (R 338.1532(1)).
    const accountPage = async () =>
      renderToStaticMarkup(createElement("div", null, await AccountPage({ searchParams: Promise.resolve({ tab: "site" }) })));
    expect(await accountPage()).toContain('name="street"');
    const saved = await redirectOf(async () => await saveOwnerAddressAction(formOf({ street: "100 Test Street", postalCode: "49503" })));
    expect(saved).toContain("address=saved");
    // Plans stay closed until an operator rebuilds the site with the new facts (#239).
    expect(await loadFactsGate(SLUG)).toEqual({ kind: "unavailable", reason: "site_out_of_date" });
    await buildFromFactsOnRecord();

    // The owner reviews the facts on /account and confirms them.
    const account = await accountPage();
    expect(account).toContain(NAME);
    expect(account).toContain("100 Test Street");
    const factsVersion = /name="factsVersion" value="([^"]+)"/.exec(account)?.[1];
    expect(factsVersion).toBeTruthy();
    const confirmed = await redirectOf(async () => await confirmFactsAction(formOf({ factsVersion: factsVersion!, attest: "yes" })));
    expect(confirmed).toMatch(/\/account\?(facts=confirmed|publish)/);
    expect(stripeCalls.filter((c) => c.method === "POST")).toHaveLength(0);

    // 5. Foundation → our checkout page → Stripe's hosted address. The trace stops here.
    expect(await redirectOf(async () => await chooseTierAction(formOf({ tier: "foundation" })))).toContain(`/checkout/${SESSION_ID}`);
    const checkout = renderToStaticMarkup(createElement("div", null, await renderCheckoutPage({ sessionId: SESSION_ID, q: {} } as never)));
    expect(checkout).toContain("$149");
    expect(await redirectOf(async () => await continueToPaymentAction(SESSION_ID))).toBe(PAY_URL);

    const posts = stripeCalls.filter((c) => c.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0]!.authorization).toMatch(/^Bearer sk_test_/);
    expect(posts[0]!.body.get("client_reference_id")).toBe(SLUG);
    expect(posts[0]!.body.get("line_items[0][price]")).toBe(PRICE);
    expect((await loadSubscription(SLUG))?.state).toBe("claimed"); // not paid, not active
    expect(outbox()).toHaveLength(2); // the ops alert and the sign-in link, both in the temp outbox
  });
});

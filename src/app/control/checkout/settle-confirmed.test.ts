import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * KK25-C1 (docs/03, "Ruling 2026-09-30 (sprint kk25)"): checkout continue and
 * the fake approve must not settle a version the owner never confirmed. Both
 * re-check `checkoutRefusal(await loadFactsGate(slug))`, the gate
 * `chooseTierAction` read, at the moment of settlement.
 *
 * Over the real files stores (prospect, served site, attestations, checkout
 * context), with the real facts gate and sale hold: the owner confirms the
 * served facts and chooses a plan; then a regenerate from changed facts is
 * planted before approve and before continue. Both refuse with the existing
 * `checkout_failed`, and nothing settles. Without the plant, both go on.
 */

const state = vi.hoisted(() => ({ completed: [] as string[], sent: 0 }));

vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "localhost:3000", "x-forwarded-proto": "http" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("@/app/_lib/accounts/current-session", () => ({
  currentSession: async () => ({ slug: "settle-roofing", accountId: "acct_settle", email: "owner@settle.test" }),
}));
vi.mock("@/app/_lib/billing/bootstrap", () => ({
  currentFakeBilling: () => ({ completeCheckout: async (id: string) => void state.completed.push(id) }),
  ensureBillingProvider: vi.fn(),
}));
vi.mock("@/app/_lib/accounts/customer-notices", () => ({ buildReceiptMessage: async () => ({ ok: false }) }));
vi.mock("@/app/_lib/accounts/customer-email", () => ({
  sendCustomerEmail: async () => {
    state.sent += 1;
    return { ok: true };
  },
}));

const SLUG = "settle-roofing";
const TEST_SESSION = "cs_test_settle_1";
const LIVE_SESSION = "cs_live_settle_1";
const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const ENV_KEYS = ["NORTHLIGHT_PROSPECTS_DIR", "NORTHLIGHT_SITES_DIR", "NORTHLIGHT_FACT_CONFIRM_DIR", "NORTHLIGHT_CHECKOUT_CONTEXT_DIR", "NORTHLIGHT_SUBSCRIPTIONS_DIR"] as const;

let dir: string;
const saved: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

const { setProviders } = await import("@/lib/providers");
const { fakeModelProvider } = await import("@/lib/providers/models/fake");
const { BusinessFacts } = await import("@/lib/schemas/site");
const { parseFixtureProof } = await import("@/lib/pipeline/fixture-proof");
const { buildCandidate } = await import("@/app/_lib/sites/candidate");
const store = await import("@/app/_lib/sites/store");
const { checkoutRefusal, loadFactsGate, confirmFacts } = await import("@/app/_lib/accounts/fact-confirm");
const { saveCheckoutContext } = await import("@/app/_lib/billing/checkout-context");
const { approveCheckoutAction } = await import("@/app/control/checkout/fake/[sessionId]/actions");
const { continueToPaymentAction } = await import("@/app/control/checkout/actions");

type Facts = import("@/lib/schemas/site").BusinessFacts;
let facts: Facts;
let proof: import("@/lib/schemas/site").ProofFeed;

async function redirectOf(run: () => Promise<void>): Promise<string> {
  try {
    await run();
  } catch (err) {
    const to = (err as { to?: string }).to;
    if (to) return to;
    throw err;
  }
  throw new Error("no redirect");
}

async function build(f: Facts) {
  const c = await buildCandidate({ slug: SLUG, record: { slug: SLUG, facts: f, proof }, stockPort: null, channel: "fixture-replay", startedAt: new Date() });
  if (c.status !== "built") throw new Error("the vandenberg replay should build");
  return c.site;
}

/** The owner confirms the served facts and chooses a plan: the gate is clear, and the context is recorded. */
async function confirmAndChoose(): Promise<void> {
  const gate = await loadFactsGate(SLUG);
  if (gate.kind !== "needs_confirmation") throw new Error(`expected the step to wait, got ${gate.kind}`);
  expect(await confirmFacts(SLUG, { factsVersion: gate.factsVersion, attested: true, accountId: "acct_settle" })).toEqual({ ok: true });
  expect(checkoutRefusal(await loadFactsGate(SLUG))).toBeNull();
  const createdAt = new Date().toISOString();
  saveCheckoutContext({ sessionId: TEST_SESSION, tenantSlug: SLUG, tier: "growth", createdAt, live: false });
  saveCheckoutContext({ sessionId: LIVE_SESSION, tenantSlug: SLUG, tier: "growth", createdAt, live: true, hostedUrl: "https://checkout.stripe.test/c/pay/cs_live_settle_1" });
}

/** A regenerate from changed facts: the record changes, and the new version is swapped in. */
async function plantRegenerate(): Promise<void> {
  const changed: Facts = { ...facts, hours: { ...facts.hours, sun: "by appointment" } };
  await store.saveProspect({ slug: SLUG, facts: changed, proof });
  const served = await store.readServedSite(SLUG);
  const next = await build(changed);
  const swapped = await store.promoteServedSite(SLUG, { replaces: served!.ref, site: next });
  expect(swapped.outcome).toBe("promoted");
}

beforeAll(() => {
  setProviders({
    models: fakeModelProvider(VANDENBERG),
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
  });
  facts = BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
  proof = parseFixtureProof(readFileSync(join(VANDENBERG, "proof.json"), "utf8"), join(VANDENBERG, "proof.json"));
});

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "northlight-settle-"));
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  process.env.NORTHLIGHT_PROSPECTS_DIR = join(dir, "prospects");
  process.env.NORTHLIGHT_SITES_DIR = join(dir, "sites");
  process.env.NORTHLIGHT_FACT_CONFIRM_DIR = join(dir, "facts");
  process.env.NORTHLIGHT_CHECKOUT_CONTEXT_DIR = join(dir, "checkout");
  process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = join(dir, "subscriptions");
  state.completed = [];
  state.sent = 0;
  await store.saveProspect({ slug: SLUG, facts, proof });
  await store.writeStoredSite(SLUG, await build(facts));
  await confirmAndChoose();
});

afterAll(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("KK25-C1: settlement re-checks the facts gate", () => {
  it("the normal path: approve settles the confirmed version", async () => {
    expect(await redirectOf(() => approveCheckoutAction(TEST_SESSION))).toBe("/account");
    expect(state.completed).toEqual([TEST_SESSION]);
    rmSync(dir, { recursive: true, force: true });
  });

  it("planted: a regenerate from changed facts between choose and approve, and approve settles nothing", async () => {
    await plantRegenerate();
    expect(await redirectOf(() => approveCheckoutAction(TEST_SESSION))).toBe(`/checkout/fake/${TEST_SESSION}?error=checkout_failed`);
    expect(state.completed).toEqual([]);
    expect(state.sent).toBe(0);
    rmSync(dir, { recursive: true, force: true });
  });

  it("the normal path: continue goes to the provider's page", async () => {
    expect(await redirectOf(() => continueToPaymentAction(LIVE_SESSION))).toBe("https://checkout.stripe.test/c/pay/cs_live_settle_1");
    rmSync(dir, { recursive: true, force: true });
  });

  it("planted: the same regenerate before continue, and the buyer never reaches the provider's page", async () => {
    await plantRegenerate();
    expect(await redirectOf(() => continueToPaymentAction(LIVE_SESSION))).toBe(`/checkout/${LIVE_SESSION}?error=checkout_failed`);
    rmSync(dir, { recursive: true, force: true });
  });
});

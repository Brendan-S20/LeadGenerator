import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The practice-area release (PB1 option B; docs/03 rulings kk27 and kk29;
 * Brendan's approval, sprint kk31), end to end over the real files stores,
 * the real sale hold, the real facts gate and the real account page:
 *
 *   - an accounting, bookkeeping or consulting professional tenant whose
 *     owner confirmed the facts (the area included) can claim and choose a
 *     plan;
 *   - law, insurance, financial advice and an absent area stay held: the
 *     claim is the gate's one refusal, the page shows the PB1a line once,
 *     and choosing a plan refuses;
 *   - a recorded name with a licensed title and no matching licence
 *     (KK28-N1) still refuses at the step, whatever the area.
 */

const state = vi.hoisted(() => ({ slug: "pb-firm", billing: 0 }));

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/app/_lib/accounts/current-session", () => ({
  currentSession: async () => ({ slug: state.slug, accountId: "acct_pb", email: "owner@pb.test" }),
}));
vi.mock("@/app/_lib/billing/bootstrap", () => ({
  ensureBillingProvider: () => {
    state.billing += 1;
  },
  currentFakeBilling: vi.fn(),
}));
vi.mock("@/app/_lib/preview-token", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/preview-token")>()),
  mintPreviewToken: async () => {
    throw new Error("no preview link on this page in the test");
  },
}));

const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const ENV_KEYS = ["NORTHLIGHT_PROSPECTS_DIR", "NORTHLIGHT_SITES_DIR", "NORTHLIGHT_FACT_CONFIRM_DIR", "NORTHLIGHT_SUBSCRIPTIONS_DIR", "NORTHLIGHT_CHECKOUT_CONTEXT_DIR"] as const;
const saved: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

const { setProviders } = await import("@/lib/providers");
const { fakeModelProvider } = await import("@/lib/providers/models/fake");
const { BusinessFacts } = await import("@/lib/schemas/site");
const { parseFixtureProof } = await import("@/lib/pipeline/fixture-proof");
const { buildCandidate } = await import("@/app/_lib/sites/candidate");
const store = await import("@/app/_lib/sites/store");
const { saleHoldOf } = await import("@/app/_lib/billing/sale-hold");
const { emptySubscription, overwriteSubscription } = await import("@/app/_lib/billing/store");
const { confirmFacts, loadFactsGate } = await import("@/app/_lib/accounts/fact-confirm");
const { PACK_HELD_LINE } = await import("@/app/_lib/accounts/copy");
const { requestMagicLink } = await import("@/app/_lib/accounts/claim");
const { chooseTierAction } = await import("./actions");
const { default: AccountPage } = await import("./page");

type Facts = import("@/lib/schemas/site").BusinessFacts;
type Site = Awaited<ReturnType<typeof buildCandidate>>;
let base: Facts;
let built: Site;
let dir: string;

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

/** A claimed professional_b2b tenant: its record, its served version (pack professional_b2b), its subscription. */
async function tenant(slug: string, over: Partial<Facts>): Promise<Facts> {
  if (built.status !== "built") throw new Error("the vandenberg replay should build");
  const facts = BusinessFacts.parse({ ...base, ...over });
  await store.saveProspect({ slug, facts });
  const site = built.site;
  await store.writeStoredSite(slug, { ...site, inputs: { ...site.inputs, plan: { ...site.inputs.plan, pack: "professional_b2b" } } });
  await overwriteSubscription({ ...emptySubscription(slug), state: "claimed", ownerEmail: "owner@pb.test", accountId: "acct_pb" });
  return facts;
}

async function confirm(slug: string): Promise<void> {
  const gate = await loadFactsGate(slug);
  if (gate.kind !== "needs_confirmation") throw new Error(`expected the step to wait, got ${gate.kind}`);
  expect(await confirmFacts(slug, { factsVersion: gate.factsVersion, attested: true, accountId: "acct_pb" })).toEqual({ ok: true });
}

const tierForm = () => {
  const form = new FormData();
  form.set("tier", "foundation");
  return form;
};

async function page(slug: string): Promise<string> {
  state.slug = slug;
  return renderToStaticMarkup(await AccountPage({ searchParams: Promise.resolve({ tab: "plan" }) })).replace(/&#x27;/g, "'");
}

beforeAll(async () => {
  setProviders({
    models: fakeModelProvider(VANDENBERG),
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
  });
  base = BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
  const proof = parseFixtureProof(readFileSync(join(VANDENBERG, "proof.json"), "utf8"), join(VANDENBERG, "proof.json"));
  built = await buildCandidate({ slug: "pb-build", record: { slug: "pb-build", facts: base, proof }, stockPort: null, channel: "fixture-replay", startedAt: new Date() });
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "nl-pb-release-"));
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  process.env.NORTHLIGHT_PROSPECTS_DIR = join(dir, "prospects");
  process.env.NORTHLIGHT_SITES_DIR = join(dir, "sites");
  process.env.NORTHLIGHT_FACT_CONFIRM_DIR = join(dir, "facts");
  process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = join(dir, "subscriptions");
  process.env.NORTHLIGHT_CHECKOUT_CONTEXT_DIR = join(dir, "checkout");
  state.billing = 0;
});

afterAll(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  rmSync(dir, { recursive: true, force: true });
});

describe("released areas: accounting, bookkeeping, consulting", () => {
  for (const area of ["accounting", "bookkeeping", "consulting"] as const) {
    it(`${area}: the hold releases, the step shows the area, and once confirmed a plan can be chosen`, async () => {
      const slug = `pb-${area}`;
      await tenant(slug, { practiceArea: area });
      expect(await saleHoldOf(slug)).toEqual({ held: false });

      const gate = await loadFactsGate(slug);
      expect(gate.kind).toBe("needs_confirmation");
      const row = gate.kind === "needs_confirmation" ? gate.rows.find((r) => r.key === "practiceArea") : undefined;
      expect(row).toEqual({ key: "practiceArea", label: "Type of business", lines: [{ accounting: "Accounting", bookkeeping: "Bookkeeping", consulting: "Consulting" }[area]] });

      await confirm(slug);
      expect((await loadFactsGate(slug)).kind).toBe("confirmed");

      state.slug = slug;
      setProviders({ ...(await import("@/lib/providers")).providers(), billing: (await import("@/lib/providers/billing")).fakeBillingProvider() });
      const to = await redirectOf(() => chooseTierAction(tierForm()));
      expect(to).not.toBe("/account?error=cannot_choose_tier");
      expect(to).not.toMatch(/error=/);
      expect(state.billing).toBe(1);

      const html = await page(slug);
      expect(html).not.toContain(PACK_HELD_LINE);
    });
  }

  it("claim step 1, with a real share token: a released tenant gets the link; a held one gets the gate's one refusal", async () => {
    process.env.PREVIEW_SHARE_SECRET = "p".repeat(40);
    process.env.ACCOUNT_MAGIC_LINK_SECRET = "a".repeat(32);
    process.env.NORTHLIGHT_THROTTLE_DIR = join(dir, "throttle");
    try {
      const { mintPreviewToken } = await vi.importActual<typeof import("@/app/_lib/preview-token")>("@/app/_lib/preview-token");
      const { fakeTransactionalEmailProvider } = await import("@/lib/providers/email");
      const sender = fakeTransactionalEmailProvider({ outbox: { dir: join(dir, "outbox") } });
      await tenant("pb-claim-open", { practiceArea: "bookkeeping" });
      await tenant("pb-claim-held", { practiceArea: "law" });
      const ask = async (slug: string) =>
        requestMagicLink(slug, "owner@pb.test", { origin: "http://localhost:3000", previewToken: await mintPreviewToken(slug), sender });
      expect(await ask("pb-claim-open")).toEqual({ ok: true, email: "owner@pb.test" });
      expect(await ask("pb-claim-held")).toEqual({ ok: false, reason: "unknown_slug" });
    } finally {
      delete process.env.PREVIEW_SHARE_SECRET;
      delete process.env.ACCOUNT_MAGIC_LINK_SECRET;
      delete process.env.NORTHLIGHT_THROTTLE_DIR;
    }
  });
});

describe("held areas and an absent area stay held, with the PB1a line", () => {
  for (const area of ["law", "insurance", "financial_advice", undefined] as const) {
    it(`${area ?? "absent"}: pack_held; the account page shows the held line once and no plan; choosing a plan refuses`, async () => {
      const slug = `pb-held-${area ?? "none"}`;
      await tenant(slug, area ? { practiceArea: area } : {});
      expect(await saleHoldOf(slug)).toEqual({ held: true, why: "pack_held" });
      const html = await page(slug);
      expect(html.split(PACK_HELD_LINE)).toHaveLength(2);
      expect(html).not.toContain('name="tier"');
      state.slug = slug;
      expect(await redirectOf(() => chooseTierAction(tierForm()))).toBe("/account?error=cannot_choose_tier");
      expect(state.billing).toBe(0);
    });
  }
});

describe("KK28-N1 still refuses", () => {
  it("a released area with a licensed title in the name and no licence: the step is unavailable, so no plan opens", async () => {
    const slug = "pb-cpa";
    await tenant(slug, { practiceArea: "accounting", displayName: "Tally Books CPA" });
    expect(await loadFactsGate(slug)).toEqual({ kind: "unavailable", reason: "licensed_title_in_name" });
    state.slug = slug;
    expect(await redirectOf(() => chooseTierAction(tierForm()))).toBe("/account?error=facts_unavailable");
  });
});

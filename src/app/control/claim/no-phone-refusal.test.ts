import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BusinessFacts } from "@/lib/schemas/site";

/**
 * Issue #54 (Brendan, 2026-10-18): launch is call-only, so the phone is the
 * only way a customer reaches the owner. A tenant whose confirmed facts have
 * no valid US phone cannot be claimed, checked out or published, and the
 * owner is told why. This is the file `NO_PHONE_REFUSAL_TEST` names in
 * `src/app/control/_components/landing-conditions.ts`.
 */

const SLUG = "vandenberg-roofing";
const FIXTURE = BusinessFacts.parse(JSON.parse(readFileSync(join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing/facts.json"), "utf8")) as unknown);
const { phone: _phone, ...WITHOUT_PHONE } = FIXTURE;

const state = vi.hoisted(() => ({
  facts: null as Record<string, unknown> | null,
  created: [] as string[],
  sent: [] as unknown[],
}));

vi.mock("@/app/_lib/sites/store", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/sites/store")>()),
  loadProspect: async (slug: string) => (state.facts && slug === SLUG ? { slug, facts: state.facts } : null),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "localhost:3000" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("@/app/_lib/accounts/current-session", () => ({ currentSession: async () => ({ slug: SLUG, accountId: "acct_a", email: "owner@vandenberg.example" }) }));
vi.mock("@/app/_lib/billing/sale-hold", () => ({ saleHoldOf: async () => ({ held: false }) }));
vi.mock("@/app/_lib/accounts/fact-confirm", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/accounts/fact-confirm")>()),
  loadFactsGate: async () => ({ kind: "off" }),
}));
vi.mock("@/app/_lib/billing/store", async (orig) => {
  const real = await orig<typeof import("@/app/_lib/billing/store")>();
  return {
    ...real,
    loadSubscription: async (slug: string) => ({ ...real.emptySubscription(slug), state: "claimed", ownerEmail: "owner@vandenberg.example" }),
    businessPlanHeldElsewhere: async () => false,
  };
});
vi.mock("@/app/_lib/billing/bootstrap", () => {
  const fake = {
    async createCheckoutSession(args: { tenantSlug: string }) {
      state.created.push(args.tenantSlug);
      return { sessionId: "cs_test_fake_new1", redirectPath: "/checkout/fake/cs_test_fake_new1", live: false };
    },
    onEvent() {},
  };
  return { ensureBillingProvider: () => {}, currentFakeBilling: () => fake, __fake: fake };
});
vi.mock("@/lib/providers", async (orig) => {
  const bootstrap = (await import("@/app/_lib/billing/bootstrap")) as unknown as { __fake: unknown };
  return { ...(await orig<typeof import("@/lib/providers")>()), providers: () => ({ billing: bootstrap.__fake }) };
});
vi.mock("@/lib/providers/billing", async (orig) => ({
  ...(await orig<typeof import("@/lib/providers/billing")>()),
  checkoutUsesStripe: () => false,
  checkoutFakeAllowed: () => true,
}));
vi.mock("@/app/_lib/billing/checkout-context", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/billing/checkout-context")>()),
  saveCheckoutContext: () => {},
}));

const { requestMagicLink } = await import("@/app/_lib/accounts/claim");
const { mintPreviewToken } = await import("@/app/_lib/preview-token");
const { chooseTierAction } = await import("../account/actions");
const { publishSite } = await import("@/app/_lib/publish/publish");
const { filesPublishStore } = await import("@/app/_lib/publish/store");
const { callablePhone, NO_PHONE_CLAIM_LINE, NO_PHONE_LINE } = await import("@/app/_lib/accounts/phone-gate");
const { PUBLISH_LINES } = await import("@/app/_lib/publish/copy");
const { errorMessage } = await import("../account/view");

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-no-phone-"));
  process.env.PREVIEW_SHARE_SECRET = "p".repeat(40);
  process.env.ACCOUNT_MAGIC_LINK_SECRET = "a".repeat(32);
  // The files-mode throttle and accounts write here, never under data/.
  process.env.NORTHLIGHT_ACCOUNTS_DIR = join(dir, "accounts");
  state.facts = null;
  state.created = [];
  state.sent = [];
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.PREVIEW_SHARE_SECRET;
  delete process.env.ACCOUNT_MAGIC_LINK_SECRET;
  delete process.env.NORTHLIGHT_ACCOUNTS_DIR;
});

async function redirectOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (err) {
    const to = (err as { to?: string }).to;
    if (typeof to === "string") return to;
    throw err;
  }
  throw new Error("expected a redirect");
}

const sender = { kind: "transactional" as const, send: async (m: unknown) => void state.sent.push(m) };

async function claim(): Promise<Awaited<ReturnType<typeof requestMagicLink>>> {
  const token = await mintPreviewToken(SLUG);
  return requestMagicLink(SLUG, "owner@vandenberg.example", { origin: "http://localhost:3000", previewToken: token, saleHold: async () => ({ held: false }), sender: sender as never });
}

function publish() {
  return publishSite(SLUG, "owner:acct_a", {
    live: true,
    allowTestMode: true,
    store: filesPublishStore({ publishRoot: join(dir, "publish") }),
    subscription: async () => ({ state: "active", live: true }) as never,
    pause: async () => null,
    factsGate: async () => ({ kind: "off" }),
    // No stored site: a tenant that passes the phone check is refused one step later, for that.
    source: { readStored: async () => null } as never,
  });
}

describe("the phone test", () => {
  it("is the /start form's: ten digits, or eleven starting with 1", () => {
    expect(callablePhone({ phone: "(616) 555-0100" })).toBe("6165550100");
    expect(callablePhone({ phone: "+1 616 555 0100" })).toBe("6165550100");
    for (const phone of [undefined, null, "", "555-0100", "616 555 01000", "2 616 555 0100"]) expect(callablePhone({ phone }), String(phone)).toBeNull();
    expect(callablePhone(null)).toBeNull();
  });
});

describe("issue #54: a tenant with no phone", () => {
  it("cannot be claimed: no sign-in email goes out and the reason is no_phone", async () => {
    state.facts = WITHOUT_PHONE;
    expect(await claim()).toEqual({ ok: false, reason: "no_phone" });
    expect(state.sent).toEqual([]);
    state.facts = { ...FIXTURE, phone: "555-0100" };
    expect(await claim()).toEqual({ ok: false, reason: "no_phone" });
  });

  it("cannot be checked out: no session is created and the account page says why", async () => {
    state.facts = WITHOUT_PHONE;
    const form = new FormData();
    form.set("tier", "foundation");
    expect(await redirectOf(() => chooseTierAction(form))).toBe("/account?error=no_phone");
    expect(state.created).toEqual([]);
    const { renderToStaticMarkup } = await import("react-dom/server");
    expect(renderToStaticMarkup(errorMessage("no_phone")).replace(/&#x27;/g, "'")).toContain(NO_PHONE_LINE);
  });

  it("cannot be published: the refusal is no_phone and the owner's line says why", async () => {
    state.facts = WITHOUT_PHONE;
    expect(await publish()).toEqual({ ok: false, reason: "no_phone", rules: [] });
    expect(PUBLISH_LINES.no_phone).toBe(NO_PHONE_LINE);
  });

  it("the owner is told to add the phone, and how", () => {
    expect(NO_PHONE_CLAIM_LINE).toMatch(/phone number/);
    expect(NO_PHONE_CLAIM_LINE).toMatch(/Contact us/);
    expect(NO_PHONE_LINE).toMatch(/check your facts/);
  });
});

describe("issue #54: a tenant with a phone passes each gate", () => {
  it("claims, opens a checkout, and reaches the step after the phone check in publish", async () => {
    state.facts = FIXTURE;
    expect(await claim()).toMatchObject({ ok: true });
    const form = new FormData();
    form.set("tier", "foundation");
    expect(await redirectOf(() => chooseTierAction(form))).not.toContain("no_phone");
    expect(state.created).toEqual([SLUG]);
    const outcome = await publish();
    expect(outcome.ok).toBe(false);
    expect(outcome.ok ? null : outcome.reason).not.toBe("no_phone");
  });
});

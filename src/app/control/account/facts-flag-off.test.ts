import { beforeEach, describe, expect, it, vi } from "vitest";

// The off path, pinned by overriding the constant (it ships on since sprint
// kk25): this file never relies on the module default.
// Issue #54's phone gate passes here; no-phone-refusal.test.ts covers the refusal.
vi.mock("@/app/_lib/accounts/phone-gate", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/accounts/phone-gate")>()),
  tenantHasPhone: async () => true,
}));
vi.mock("@/app/_lib/accounts/fact-confirm-flag", () => ({ FACT_CONFIRM_STEP_ENABLED: false }));

/**
 * The confirm step with the flag off (L10-kk2): checkout
 * behaves exactly as before, reading no fact, no served site and no ledger,
 * and the two step actions write nothing and go back to /account. The store
 * modules are replaced with ones that throw if touched.
 */

const loadSubscription = vi.hoisted(() => vi.fn(async () => ({ state: "active" })));
const touched = vi.hoisted(() => ({ reads: [] as string[] }));

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("@/app/_lib/accounts/current-session", () => ({
  currentSession: async () => ({ slug: "alpha-roofing", accountId: "acct_alpha", email: "owner@alpha.test" }),
}));
vi.mock("@/app/_lib/billing/store", () => ({ loadSubscription }));
vi.mock("@/app/_lib/billing/bootstrap", () => ({ ensureBillingProvider: vi.fn(), currentFakeBilling: vi.fn() }));
// PB1's sale hold, open here: these tenants have no built site, and PB1 has its own suite (sale-hold-actions.test.ts).
vi.mock("@/app/_lib/billing/sale-hold", () => ({ saleHoldOf: async () => ({ held: false }) }));
vi.mock("@/app/_lib/sites/attestations", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/sites/attestations")>()),
  attestationStoreFor: () => {
    touched.reads.push("attestations");
    throw new Error("the ledger was read with the flag off");
  },
}));
vi.mock("@/app/_lib/sites/store", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/sites/store")>()),
  loadProspect: async () => {
    touched.reads.push("prospect");
    throw new Error("facts were read with the flag off");
  },
  readServedSite: async () => {
    touched.reads.push("served");
    throw new Error("the site was read with the flag off");
  },
}));

const { chooseTierAction, confirmFactsAction, reportFactsAction } = await import("./actions");
const { errorMessage } = await import("./view");
const { FACTS_ERROR_LINES } = await import("@/app/_lib/accounts/fact-confirm-copy");
const { renderToStaticMarkup } = await import("react-dom/server");
const { FACT_CONFIRM_STEP_ENABLED } = await import("@/app/_lib/accounts/fact-confirm-flag");

async function redirectOf(run: () => Promise<void>): Promise<string> {
  try {
    await run();
  } catch (err) {
    const to = (err as { to?: string }).to;
    if (to) return to;
    throw err;
  }
  throw new Error("the action did not redirect");
}

beforeEach(() => {
  touched.reads = [];
  loadSubscription.mockClear();
});

describe("the flag off", () => {
  it("is off here, by override", () => {
    expect(FACT_CONFIRM_STEP_ENABLED).toBe(false);
  });

  it("chooseTierAction goes straight to the subscription, reading nothing of the step", async () => {
    const form = new FormData();
    form.set("tier", "foundation");
    expect(await redirectOf(() => chooseTierAction(form))).toBe("/account?error=cannot_choose_tier");
    expect(loadSubscription).toHaveBeenCalledOnce();
    expect(touched.reads).toEqual([]);
  });

  it("KK6-M2: a facts error code gets the old generic line, never placeholder text", () => {
    const html = renderToStaticMarkup(errorMessage("facts_held"));
    expect(html).toContain("Something went wrong.");
    for (const line of Object.values(FACTS_ERROR_LINES)) expect(html).not.toContain(line.replace(/'/g, "&#x27;"));
  });

  it("the step's actions write nothing and go back to /account", async () => {
    const form = new FormData();
    form.set("factsVersion", "a".repeat(64));
    form.set("attest", "yes");
    form.set("note", "x");
    expect(await redirectOf(() => confirmFactsAction(form))).toBe("/account");
    expect(await redirectOf(() => reportFactsAction(form))).toBe("/account");
    expect(touched.reads).toEqual([]);
  });
});

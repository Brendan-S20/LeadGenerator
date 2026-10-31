import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FactsGate } from "@/app/_lib/accounts/fact-confirm-gate";

/**
 * The server actions around the confirm step (L10-kk2), with the flag on:
 * `chooseTierAction` refuses before the subscription or the billing provider
 * is touched unless the current facts are confirmed; the two step actions act
 * for the session's own tenant and account, never for anything the form
 * names. The gate itself is tested in `fact-confirm.test.ts`; here it is
 * stubbed so each branch of the wiring is reached. Deleting the refusal in
 * `chooseTierAction` turns the first three cases red.
 */

const state = vi.hoisted(() => ({
  gate: { kind: "needs_confirmation", factsVersion: "a".repeat(64), rows: [] } as FactsGate,
  confirmCalls: [] as unknown[][],
  reportCalls: [] as unknown[][],
  result: { ok: true } as { ok: true } | { ok: false; error: string },
}));
const loadSubscription = vi.hoisted(() => vi.fn(async () => ({ state: "active" })));
const ensureBillingProvider = vi.hoisted(() => vi.fn());

// Issue #54's phone gate passes here; no-phone-refusal.test.ts covers the refusal.
vi.mock("@/app/_lib/accounts/phone-gate", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/accounts/phone-gate")>()),
  tenantHasPhone: async () => true,
}));
vi.mock("@/app/_lib/accounts/fact-confirm-flag", () => ({ FACT_CONFIRM_STEP_ENABLED: true }));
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
vi.mock("@/app/_lib/billing/bootstrap", () => ({ ensureBillingProvider, currentFakeBilling: vi.fn() }));
// PB1's sale hold, open here: these tenants have no built site, and PB1 has its own suite (sale-hold-actions.test.ts).
vi.mock("@/app/_lib/billing/sale-hold", () => ({ saleHoldOf: async () => ({ held: false }) }));
vi.mock("@/app/_lib/accounts/fact-confirm", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/accounts/fact-confirm")>()),
  loadFactsGate: async () => state.gate,
  confirmFacts: async (...args: unknown[]) => {
    state.confirmCalls.push(args);
    return state.result;
  },
  reportFacts: async (...args: unknown[]) => {
    state.reportCalls.push(args);
    return state.result;
  },
}));

const { chooseTierAction, confirmFactsAction, reportFactsAction } = await import("./actions");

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

function tierForm(): FormData {
  const form = new FormData();
  form.set("tier", "foundation");
  return form;
}

function unavailableTierForm(): FormData {
  const form = new FormData();
  // Issue #129: every tier on the ladder is available, so a tier off it stands in.
  form.set("tier", "enterprise");
  return form;
}

beforeEach(() => {
  state.confirmCalls = [];
  state.reportCalls = [];
  state.result = { ok: true };
  loadSubscription.mockClear();
  ensureBillingProvider.mockClear();
});

describe("chooseTierAction with the step on", () => {
  it("refuses a tier it cannot sell before the facts gate, subscription or billing is touched", async () => {
    // A deployment (VERCEL set): no fake, so only an available tier sells (issue #62).
    vi.stubEnv("VERCEL", "1");
    expect(await redirectOf(() => chooseTierAction(unavailableTierForm()))).toBe("/account?error=invalid_tier");
    expect(loadSubscription).not.toHaveBeenCalled();
    expect(ensureBillingProvider).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });

  const refusals: Array<[FactsGate, string]> = [
    [{ kind: "needs_confirmation", factsVersion: "a".repeat(64), rows: [] }, "facts_unconfirmed"],
    [{ kind: "held", factsVersion: "a".repeat(64), reportedAt: "2026-09-29T12:00:00.000Z" }, "facts_held"],
    [{ kind: "unavailable", reason: "store_unavailable" }, "facts_unavailable"],
  ];
  for (const [gate, code] of refusals) {
    it(`refuses (${gate.kind}) before the subscription or billing is touched`, async () => {
      state.gate = gate;
      expect(await redirectOf(() => chooseTierAction(tierForm()))).toBe(`/account?error=${code}`);
      expect(loadSubscription).not.toHaveBeenCalled();
      expect(ensureBillingProvider).not.toHaveBeenCalled();
    });
  }

  it("passes a confirmed tenant on to the subscription check", async () => {
    state.gate = { kind: "confirmed", factsVersion: "a".repeat(64), confirmedAt: "2026-09-29T12:00:00.000Z", rows: [] };
    // An active plan cannot choose a tier again: reaching that refusal proves the gate let it through.
    expect(await redirectOf(() => chooseTierAction(tierForm()))).toBe("/account?error=cannot_choose_tier");
    expect(loadSubscription).toHaveBeenCalledWith("alpha-roofing");
  });
});

describe("the step's actions", () => {
  it("confirm acts for the session's tenant and account, reads only the version and the box", async () => {
    const form = new FormData();
    form.set("factsVersion", "b".repeat(64));
    form.set("attest", "yes");
    form.set("slug", "beta-plumbing");
    form.set("accountId", "acct_beta");
    expect(await redirectOf(() => confirmFactsAction(form))).toBe("/account?facts=confirmed");
    expect(state.confirmCalls).toEqual([["alpha-roofing", { factsVersion: "b".repeat(64), attested: true, accountId: "acct_alpha" }]]);
  });

  it("an unticked box is not a confirmation, and a refusal lands on its error line", async () => {
    state.result = { ok: false, error: "facts_not_attested" };
    const form = new FormData();
    form.set("factsVersion", "b".repeat(64));
    form.set("attest", "on");
    expect(await redirectOf(() => confirmFactsAction(form))).toBe("/account?error=facts_not_attested");
    expect(state.confirmCalls[0]![1]).toMatchObject({ attested: false });
  });

  it("report acts for the session's tenant and passes every ticked fact and the note", async () => {
    const form = new FormData();
    form.set("factsVersion", "b".repeat(64));
    form.append("wrong", "phone");
    form.append("wrong", "hours");
    form.set("note", "Closed Saturdays.");
    form.set("slug", "beta-plumbing");
    expect(await redirectOf(() => reportFactsAction(form))).toBe("/account?facts=reported");
    expect(state.reportCalls).toEqual([
      ["alpha-roofing", { factsVersion: "b".repeat(64), fields: ["phone", "hours"], note: "Closed Saturdays.", accountId: "acct_alpha" }],
    ]);
  });
});

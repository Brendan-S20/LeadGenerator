import { describe, expect, it, vi } from "vitest";

/**
 * Issue: a successful domain connect or check, and deleting a request or
 * marking it not a request, came back to bare /account, so the page opened on
 * Overview, not the tab that draws the result. Each action is run for real
 * here with its stores stood in, and its return is put through `tabFor`.
 */

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("@/app/_lib/accounts/current-session", () => ({
  currentSession: async () => ({ slug: "alpha-roofing", accountId: "acct_alpha", email: "owner@alpha.test" }),
}));
vi.mock("@/app/_lib/billing/store", () => ({ loadSubscription: async () => ({ state: "active", tier: "growth", publishedAt: "2026-12-01T00:00:00.000Z" }) }));
vi.mock("@/app/_lib/domains/owner", () => ({
  connectOwnerDomain: async () => ({ ok: true }),
  checkOwnerDomain: async () => ({ ok: true }),
  removeTenantDomain: async () => ({ ok: true }),
}));
vi.mock("@/app/_lib/leads/owner", () => ({
  ownerRequestsVisible: () => true,
  deleteOwnerRequest: async () => true,
  setOwnerNotRequest: async () => true,
}));

const { connectDomainAction, checkDomainAction, removeDomainAction } = await import("./domain-actions");
const { deleteLeadAction, notRequestLeadAction } = await import("./lead-actions");
const { tabFor } = await import("./portal/tabs");

async function landing(run: () => Promise<void>): Promise<string> {
  try {
    await run();
  } catch (e) {
    const to = (e as { to?: string }).to;
    if (to === undefined) throw e;
    const url = new URL(to, "http://local.test");
    return tabFor(Object.fromEntries(url.searchParams));
  }
  throw new Error("no redirect");
}

function form(fields: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

const LEAD = "0f0e0d0c-0b0a-4000-8000-000000000001";

describe("an account action comes back to the tab that draws its result", () => {
  it("domain connect, check and remove land on Plan & domain", async () => {
    expect(await landing(() => connectDomainAction(form({ domain: "alpha-roofing.example" })))).toBe("plan");
    expect(await landing(() => checkDomainAction())).toBe("plan");
    expect(await landing(() => removeDomainAction())).toBe("plan");
  });

  it("deleting a request, or marking it not a request, lands on Requests", async () => {
    expect(await landing(() => deleteLeadAction(form({ id: LEAD })))).toBe("requests");
    expect(await landing(() => notRequestLeadAction(form({ id: LEAD, notRequest: "1" })))).toBe("requests");
  });
});

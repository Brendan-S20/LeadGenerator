import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The checkout summary renders only the signed-in account's own session (security review 2026-09-28, M3). */

const state = vi.hoisted(() => ({ session: null as { slug: string } | null }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("@/app/_lib/accounts/current-session", () => ({ currentSession: async () => state.session }));

const { renderCheckoutPage } = await import("./checkout-page");
const { saveCheckoutContext } = await import("@/app/_lib/billing/checkout-context");

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "customerready-checkout-page-"));
  process.env.NORTHLIGHT_CHECKOUT_CONTEXT_DIR = dir;
  saveCheckoutContext({ sessionId: "cs_test_fake_alpha", tenantSlug: "alpha-roofing", tier: "growth", createdAt: "2026-09-28T00:00:00.000Z", live: false });
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.NORTHLIGHT_CHECKOUT_CONTEXT_DIR;
});

const noop = async () => undefined;
async function outcome(sessionId: string): Promise<string> {
  try {
    await renderCheckoutPage({ sessionId, q: {}, approve: noop, continueToPayment: noop });
    return "rendered";
  } catch (err) {
    const e = err as Error & { to?: string };
    return e.to ?? e.message;
  }
}

describe("renderCheckoutPage", () => {
  it("renders for the owning account", async () => {
    state.session = { slug: "alpha-roofing" };
    expect(await outcome("cs_test_fake_alpha")).toBe("rendered");
  });

  it("is the same 404 for another tenant's session, a missing one and a malformed id", async () => {
    state.session = { slug: "beta-plumbing" };
    expect(await outcome("cs_test_fake_alpha")).toBe("NEXT_NOT_FOUND");
    state.session = { slug: "alpha-roofing" };
    expect(await outcome("cs_test_fake_missing")).toBe("NEXT_NOT_FOUND");
    expect(await outcome("../cs_test_fake_alpha")).toBe("NEXT_NOT_FOUND");
  });

  it("signed out goes to the account page's signed-out line", async () => {
    state.session = null;
    expect(await outcome("cs_test_fake_alpha")).toBe("/account?error=signed_out");
  });
});

import { describe, expect, it, vi } from "vitest";
import { SampleRecordRefusal } from "@/lib/schemas/sample";

/**
 * SG1, checkout (docs/03 INV-10, ruling 2026-09-29, sprint kk): a signed-in
 * session on a made-up sample's slug never reaches checkout. The tier action
 * refuses before the subscription is read or a checkout session is created.
 * Deleting the `refuseSampleTenant` line in `chooseTierAction` turns this red.
 */
const loadSubscription = vi.fn(async () => ({ state: "claimed" }));
const ensureBillingProvider = vi.fn();

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
const session = { slug: "quarrenby-marine" };
vi.mock("@/app/_lib/accounts/current-session", () => ({
  currentSession: async () => ({ slug: session.slug, email: "owner@example.com" }),
}));
vi.mock("@/app/_lib/billing/store", () => ({ loadSubscription }));
vi.mock("@/app/_lib/billing/bootstrap", () => ({ ensureBillingProvider, currentFakeBilling: vi.fn() }));

// A test sample, and the three issue #43 demos.
describe.each(["quarrenby-marine", "tessaloma-plumbing", "cobbanridge-roofing", "halvernook-heating-cooling"])("checkout, %s", (slug) => {
  it("chooseTierAction refuses a sample before the subscription or the billing provider is touched", async () => {
    session.slug = slug;
    const { chooseTierAction } = await import("./actions");
    const form = new FormData();
    form.set("tier", "foundation");
    let caught: unknown;
    try {
      await chooseTierAction(form);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(SampleRecordRefusal);
    expect((caught as SampleRecordRefusal).path).toBe("checkout");
    expect(loadSubscription).not.toHaveBeenCalled();
    expect(ensureBillingProvider).not.toHaveBeenCalled();
  });
});

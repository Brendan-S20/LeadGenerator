import { describe, expect, it } from "vitest";
import { BillingError, type PortalSessionArgs, type SubscriptionPortal } from "@/lib/providers/billing";
import { emptySubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { accountReturnUrl, openCardUpdate } from "./card-update";

/**
 * The update-card control (L10-gg5) under the queen's binding conditions for
 * its wiring: the session id comes from the signed-in account's own record,
 * never the request; every refusal, the live gate included, is the one
 * failure outcome the page shows as the approved line.
 */

const MINE = "cs_test_fake_mine";
const RETURN = "http://localhost:3000/account";

const records: Record<string, SubscriptionRecord> = {
  "alpha-roofing": { ...emptySubscription("alpha-roofing"), state: "past_due", activeSessionId: MINE, live: false },
  "beta-plumbing": { ...emptySubscription("beta-plumbing"), state: "past_due", activeSessionId: "cs_test_fake_theirs", live: false },
};

function portal(result: () => Promise<{ url: string; test: boolean }>): { portal: SubscriptionPortal; asked: PortalSessionArgs[] } {
  const asked: PortalSessionArgs[] = [];
  return {
    asked,
    portal: {
      async portalSession(args) {
        asked.push(args);
        return result();
      },
    },
  };
}

const deps = (p: SubscriptionPortal, over: Partial<Record<string, SubscriptionRecord>> = {}) => ({
  loadRecord: async (slug: string) => (over[slug] ?? records[slug] ?? emptySubscription(slug)) as SubscriptionRecord,
  portal: () => p,
  returnUrl: RETURN,
});

describe("openCardUpdate", () => {
  it("opens the portal for the signed-in slug's own record's session, with the /account return URL", async () => {
    const p = portal(async () => ({ url: `/billing/fake-portal/${MINE}`, test: true }));
    expect(await openCardUpdate("alpha-roofing", deps(p.portal))).toEqual({ kind: "redirect", url: `/billing/fake-portal/${MINE}` });
    expect(p.asked).toEqual([{ sessionId: MINE, returnUrl: RETURN }]);
  });

  it("every portal refusal or error is the one failure outcome: live_disabled, portal_misconfigured, not_configured, a network fault", async () => {
    for (const err of [
      new BillingError("live_disabled", "live billing is off"),
      new BillingError("not_configured", "portal", { code: "portal_misconfigured" }),
      new BillingError("not_configured", "no key"),
      new TypeError("fetch failed"),
    ]) {
      const p = portal(async () => Promise.reject(err));
      expect(await openCardUpdate("alpha-roofing", deps(p.portal))).toEqual({ kind: "refused", why: "portal_failed" });
    }
  });

  it("past due only, and a record with no session refuses without calling the portal", async () => {
    const p = portal(async () => ({ url: "/x", test: true }));
    expect(await openCardUpdate("alpha-roofing", deps(p.portal, { "alpha-roofing": { ...records["alpha-roofing"]!, state: "active" } }))).toEqual({
      kind: "refused",
      why: "not_past_due",
    });
    expect(await openCardUpdate("alpha-roofing", deps(p.portal, { "alpha-roofing": { ...records["alpha-roofing"]!, activeSessionId: null } }))).toEqual({
      kind: "refused",
      why: "no_session",
    });
    expect(p.asked).toEqual([]);
  });

  it("the return URL is the control host's /account: the request's localhost origin in development, else https on CONTROL_DOMAIN", () => {
    expect(accountReturnUrl("http://localhost:3000", {})).toBe("http://localhost:3000/account");
    // The default is the bare domain (2026-09-29, docs/12), set or unset, and
    // the request's own non-local origin never moves it.
    for (const env of [{}, { CONTROL_DOMAIN: "" }, { CONTROL_DOMAIN: "customerready.app" }]) {
      expect(accountReturnUrl("https://customerready.app", env)).toBe("https://customerready.app/account");
      expect(accountReturnUrl("https://app.customerready.app", env)).toBe("https://customerready.app/account");
      expect(accountReturnUrl("https://vandenberg-roofing.customerready.app", env)).toBe("https://customerready.app/account");
      expect(accountReturnUrl("not a url", env)).toBe("https://customerready.app/account");
    }
    expect(accountReturnUrl("https://evil.example", { CONTROL_DOMAIN: "app.example.test" })).toBe("https://app.example.test/account");
  });
});

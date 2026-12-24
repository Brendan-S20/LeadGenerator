import { beforeEach, describe, expect, it, vi } from "vitest";

/** Issue #64: the two actions take the tenant from the signed-in session, never from the form. */

const h = vi.hoisted(() => ({ session: null as { slug: string } | null, off: vi.fn(), decide: vi.fn() }));

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("@/app/_lib/accounts/current-session", () => ({ currentSession: async () => h.session }));
vi.mock("@/app/_lib/gbp/wiring", () => ({ appGbpStore: () => null }));
vi.mock("@/app/_lib/gbp/drift-wiring", () => ({ appDriftDecideDeps: () => null }));
vi.mock("@/app/_lib/gbp/permission-off", () => ({ turnOffPermission: h.off }));
vi.mock("@/app/_lib/gbp/drift-owner", () => ({ decideDriftForOwner: h.decide }));

import { gbpDriftDecideAction } from "./gbp-drift-actions";
import { gbpPermissionOffAction } from "./gbp-permission-actions";

const to = async (run: () => Promise<void>): Promise<string> => {
  try {
    await run();
    return "";
  } catch (e) {
    return (e as { to: string }).to;
  }
};
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

beforeEach(() => {
  h.session = { slug: "alpha" };
  h.off.mockReset().mockResolvedValue("off");
  h.decide.mockReset().mockResolvedValue({ status: "dismissed" });
});

describe("account actions for the change questions and off switches", () => {
  it("signed out: nothing runs", async () => {
    h.session = null;
    expect(await to(() => gbpPermissionOffAction(form({ permission: "profile_info" })))).toBe("/account?error=signed_out");
    expect(await to(() => gbpDriftDecideAction(form({ itemId: "x", decision: "approve" })))).toBe("/account?error=signed_out");
    expect(h.off).not.toHaveBeenCalled();
    expect(h.decide).not.toHaveBeenCalled();
  });

  it("uses the session's tenant even when the form names another", async () => {
    await to(() => gbpPermissionOffAction(form({ permission: "profile_info", slug: "beta", tenant: "beta" })));
    await to(() => gbpDriftDecideAction(form({ itemId: "x", decision: "dismiss", slug: "beta" })));
    expect(h.off.mock.calls[0]![0]).toBe("alpha");
    expect(h.decide.mock.calls[0]![0]).toBe("alpha");
  });

  it("returns to the section with the result", async () => {
    expect(await to(() => gbpPermissionOffAction(form({ permission: "site_reviews" })))).toBe("/account?tab=site&gbp_off=site_reviews#gbp-permissions");
    h.off.mockRejectedValueOnce(new Error("db"));
    expect(await to(() => gbpPermissionOffAction(form({ permission: "site_reviews" })))).toBe("/account?tab=site&gbp_off=failed#gbp-permissions");
    expect(await to(() => gbpDriftDecideAction(form({ itemId: "x", decision: "dismiss" })))).toBe("/account?tab=site&gbp_q=saved#gbp-changes");
    h.decide.mockRejectedValueOnce(new Error("db"));
    expect(await to(() => gbpDriftDecideAction(form({ itemId: "x", decision: "dismiss" })))).toBe("/account?tab=site&gbp_q=failed#gbp-changes");
  });

  // Any refusal of the write, a new reason included, shows the existing unavailable line and never "saved".
  it.each(["no_notice", "a_reason_added_later"])("an approve refused with %s shows the failure, not a success", async (reason) => {
    h.decide.mockResolvedValueOnce({ status: "refused", reason });
    expect(await to(() => gbpDriftDecideAction(form({ itemId: "x", decision: "approve" })))).toBe("/account?tab=site&gbp_q=failed#gbp-changes");
  });
});

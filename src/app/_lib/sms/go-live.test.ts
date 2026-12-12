import { afterEach, describe, expect, it, vi } from "vitest";
import { reportGoLiveTexting } from "./go-live";
import { opsSmsView, opsSmsViewIfLive } from "./ops";
import { smsWorld } from "./testing";

/** Issue #12: the 12-A check reported at go-live and in /ops. */

afterEach(() => vi.restoreAllMocks());

const depsOf = (w: Awaited<ReturnType<typeof smsWorld>>) => ({ live: true, sms: () => w.sms, calls: () => w.calls });

describe("reportGoLiveTexting (#12)", () => {
  it("names and logs the missing piece for a texting plan that is not ready", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const w = await smsWorld({ approved: false });
    expect(await reportGoLiveTexting(w.tenant.slug, w.tenant.subscription, depsOf(w))).toBe("registration");
    expect(warn).toHaveBeenCalledWith(JSON.stringify({ event: "sms.go_live.not_ready", tenantSlug: w.tenant.slug, missing: "registration" }));
  });

  it("says nothing for a ready client", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const w = await smsWorld();
    expect(await reportGoLiveTexting(w.tenant.slug, w.tenant.subscription, depsOf(w))).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it("reads no store with the flags off (production default) or on a plan without texting", async () => {
    const sms = vi.fn(() => {
      throw new Error("must not be read");
    });
    const sub = { state: "active", tier: "command" } as const;
    expect(await reportGoLiveTexting("kent-plumbing", sub, { sms })).toBeNull();
    expect(await reportGoLiveTexting("kent-plumbing", { ...sub, tier: "foundation" }, { sms, live: true })).toBeNull();
    expect(sms).not.toHaveBeenCalled();
  });

  it("fails closed as unknown when a store cannot be built", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const sms = () => {
      throw new Error("down");
    };
    expect(await reportGoLiveTexting("kent-plumbing", { state: "active", tier: "command" }, { live: true, sms })).toBe("unknown");
  });
});

describe("/ops texting view (#12)", () => {
  it("shows the missing piece for the tenant's plan", async () => {
    const w = await smsWorld({ template: null });
    const numbers = { calls: w.calls, mainAccountSid: null };
    expect(await opsSmsView(w.tenant.slug, w.sms, numbers, w.tenant.subscription)).toMatchObject({ sender: { ready: false, missing: "template" } });
  });

  it("reads no plan while texting is off", async () => {
    const plan = vi.fn();
    expect(await opsSmsViewIfLive("kent-plumbing", false, () => { throw new Error("no"); }, undefined, plan)).toBeNull();
    expect(plan).not.toHaveBeenCalled();
  });
});

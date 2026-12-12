import { afterEach, describe, expect, it, vi } from "vitest";
import { consentPromptVersion } from "./copy";
import { sendText, type SmsDeps } from "./send";
import { CUSTOMER, OTHER, smsWorld } from "./testing";

/** Issue #12: the 12-A sender check in front of every text-back. */

afterEach(() => vi.restoreAllMocks());

/** A sender whose wording is saved but was never approved: only the 12-A check catches it. */
async function unapprovedWording() {
  const w = await smsWorld();
  const real = w.sms.account.bind(w.sms);
  const sms: SmsDeps["sms"] = { ...w.sms, account: async (slug) => ({ ...(await real(slug))!, templateApprovedAt: null }) };
  await w.sms.appendConsent(w.tenant.slug, { phone: CUSTOMER, event: "opt_in", source: "call_keypress", evidence: "heard", promptVersion: consentPromptVersion("heard"), at: w.deps.now!() });
  return { ...w, deps: { ...w.deps, sms } };
}

describe("text-back sender readiness (#12, 12-A)", () => {
  it("refuses a text-back, names the missing piece, logs it without the caller, and sends nothing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const w = await unapprovedWording();
    const send = vi.spyOn(w.messaging, "sendSms");
    expect(await sendText(w.tenant, { to: CUSTOMER, body: "Sorry we missed you.", kind: "text_back" }, w.deps)).toEqual({ ok: false, reason: "not_registered", missing: "template" });
    expect(send).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(JSON.stringify({ event: "sms.text_back.not_ready", tenantSlug: w.tenant.slug, missing: "template" }));
    expect(JSON.stringify(warn.mock.calls)).not.toContain(CUSTOMER);
  });

  it("names the registration when the campaign is not approved", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const w = await smsWorld({ approved: false });
    expect(await sendText(w.tenant, { to: OTHER, body: "Hi.", kind: "text_back" }, w.deps)).toEqual({ ok: false, reason: "not_registered", missing: "registration" });
  });

  it("does not gate an owner's reply on the text-back wording", async () => {
    const w = await unapprovedWording();
    await w.sms.recordMessage(w.tenant.slug, { direction: "inbound", kind: "inbound", counterpart: CUSTOMER, businessNumber: w.number.e164, body: "Are you open?", segments: 1, providerSid: null, at: w.deps.now!() });
    expect((await sendText(w.tenant, { to: CUSTOMER, body: "Yes.", kind: "reply" }, w.deps)).ok).toBe(true);
  });
});

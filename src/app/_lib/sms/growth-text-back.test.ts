import { describe, expect, it, vi } from "vitest";
import { CALL_TRACKING_LIVE } from "@/app/_lib/call-tracking/flag";
import { handleTwilioWebhook, type WebhookDeps } from "@/app/_lib/call-tracking/webhook";
import { callSid } from "@/app/_lib/call-tracking/testing";
import { GROWTH_SMS_ALERTS_LIVE } from "@/app/_lib/growth-sms/flag";
import { growthSmsAllows } from "@/app/_lib/growth-sms/gate";
import { optedIn, smsWorld as alertWorld } from "@/app/_lib/growth-sms/testing";
import { GBP_ENABLED } from "@/app/_lib/gbp/flag";
import { REVIEW_REPLIES_LIVE } from "@/app/_lib/review-replies/flag";
import { SMS_TEXT_BACK_LIVE } from "./flag";
import { smsAllows } from "./gate";
import { BUSINESS, CUSTOMER, ENV, signedSms, smsWorld } from "./testing";
import { handleTextBackKeypress, onDialEnded } from "./webhook";

/**
 * Issue #68: Growth ($299) gets #158's missed-call press-1 text-back, through
 * the same prompt, keypress consent and send as Command. Only `smsAllows`
 * widened. The two text-back flags are passed as live here; the real flag
 * constants stay false and are asserted below. Every delivery is built and
 * signed here, the sender and messaging are fakes; nothing reaches Twilio.
 */

type Tier = "foundation" | "growth" | "command";
type State = "none" | "claimed" | "active" | "past_due" | "canceled";

describe("smsAllows: Growth and Command, active or past due, only with both flags", () => {
  it("passes Growth and Command, active or past due, when live", () => {
    for (const tier of ["growth", "command"] as const) {
      for (const state of ["active", "past_due"] as const) expect(smsAllows({ tier, state }, true)).toBe(true);
    }
  });

  it("refuses Foundation, no tier, and every other state", () => {
    for (const state of ["active", "past_due", "canceled"] as const) expect(smsAllows({ tier: "foundation", state }, true)).toBe(false);
    expect(smsAllows({ tier: null, state: "active" } as never, true)).toBe(false);
    for (const tier of ["growth", "command"] as const) {
      for (const state of ["none", "claimed", "canceled", "trialing", "paused"]) expect(smsAllows({ tier, state } as never, true)).toBe(false);
    }
  });

  it("refuses everyone with the real flags, which are false", () => {
    for (const tier of ["foundation", "growth", "command"] as const) {
      expect(smsAllows({ tier, state: "active" })).toBe(false);
      expect(growthSmsAllows({ tier, state: "active" })).toBe(false);
    }
  });
});

/** A missed call to the tenant's tracking number, through the real call webhook, the real `onDialEnded` and the #68 alert. */
async function missedCallWorld(tier: Tier, state: State = "active", flags: { textBack: boolean; alerts: boolean; calls: boolean } = { textBack: true, alerts: true, calls: true }) {
  const w = await smsWorld();
  const tenant = { ...w.tenant, subscription: { ...w.tenant.subscription, tier, state } };
  const smsDeps = { ...w.deps, tenant: async (slug: string) => (slug === tenant.slug ? tenant : null), live: flags.textBack && flags.calls };
  // Opted in while live (as /account would), then the flag under test applies to the call.
  const alerts = alertWorld({ plan: { tier, state }, live: true });
  if (growthSmsAllows({ tier, state }, true)) await optedIn(alerts, tenant.slug);
  const sid = callSid(41);
  await w.calls.recordCallStart(w.number, { providerCallSid: sid, caller: CUSTOMER, at: w.deps.now!() });
  const deps: WebhookDeps = {
    live: flags.calls,
    origin: w.deps.origin,
    env: ENV,
    store: () => w.calls,
    subaccountToken: w.deps.subaccountToken,
    subaccountOwner: (s) => w.sms.accountBySubaccount(s),
    onDialEnded: (call, n) => onDialEnded(call, n, smsDeps),
    sms: { ...alerts.deps, live: flags.alerts },
  };
  const dial = () => handleTwilioWebhook("dial", signedSms("dial", { CallSid: sid, To: BUSINESS, From: CUSTOMER, DialCallStatus: "no-answer", DialCallDuration: "0" }), deps);
  const answered = (callId: string, seconds: number) =>
    handleTwilioWebhook("dial", signedSms("dial", { CallSid: callId, To: BUSINESS, From: CUSTOMER, DialCallStatus: "completed", DialCallDuration: String(seconds) }), deps);
  const press1 = () => handleTextBackKeypress(signedSms("textback", { Digits: "1", From: CUSTOMER, To: BUSINESS }), smsDeps);
  const ownerAlerts = async () => (await alerts.store.alerts(tenant.slug)).filter((r) => r.trigger === "missed_call");
  const ownerTexts = () => alerts.sender.sent.filter((m) => m.channel.kind === "platform" && !m.body.includes("You're signed up") && /Missed call/.test(m.body));
  return { w, alerts, dial, answered, press1, ownerAlerts, ownerTexts };
}

describe("Growth's missed-call press-1 offer (text-back flags passed as live)", () => {
  for (const state of ["active", "past_due"] as const) {
    it(`Growth ${state}: the call is offered the text, and pressing 1 sends the one text-back`, async () => {
      const s = await missedCallWorld("growth", state);
      const out = await s.dial();
      expect(out.body).toContain("<Gather");
      expect(out.body).toContain("/textback");
      await s.press1();
      expect(await s.w.sms.latestConsent("kent-plumbing", CUSTOMER)).toMatchObject({ event: "opt_in", source: "call_keypress" });
      expect(s.w.messaging.sent).toHaveLength(1);
      expect(s.w.messaging.sent[0]).toMatchObject({ from: BUSINESS, to: CUSTOMER });
    });
  }

  it("Command still gets the offer", async () => {
    const s = await missedCallWorld("command");
    expect((await s.dial()).body).toContain("<Gather");
  });

  it("Foundation gets no offer, no consent row and no text", async () => {
    const s = await missedCallWorld("foundation");
    const out = await s.dial();
    expect(out.body).not.toContain("<Gather");
    expect(out.body).toContain("<Hangup/>");
    await s.press1();
    expect(s.w.sms.consentRows).toHaveLength(0);
    expect(s.w.messaging.sent).toHaveLength(0);
  });

  for (const state of ["canceled", "claimed", "none"] as const) {
    it(`a ${state} Growth plan gets no offer`, async () => {
      const s = await missedCallWorld("growth", state);
      expect((await s.dial()).body).not.toContain("<Gather");
      expect(s.w.messaging.sent).toHaveLength(0);
    });
  }

  it("the press-1 offer is not behind GROWTH_SMS_ALERTS_LIVE: alerts off, the offer still shows", async () => {
    const s = await missedCallWorld("growth", "active", { textBack: true, alerts: false, calls: true });
    expect((await s.dial()).body).toContain("<Gather");
    expect(await s.ownerAlerts()).toEqual([]);
  });
});

describe("Growth's missed call reaches the owner alert (alerts flag passed as live)", () => {
  for (const state of ["active", "past_due"] as const) {
    it(`Growth ${state}: the missed call is considered for the owner alert and sends one`, async () => {
      const s = await missedCallWorld("growth", state);
      await s.dial();
      expect((await s.ownerAlerts()).map((r) => r.status)).toEqual(["sent"]);
      expect(s.ownerTexts()).toHaveLength(1);
    });
  }

  it("Foundation is not considered: no alert row, no owner text", async () => {
    const s = await missedCallWorld("foundation");
    await s.dial();
    expect(await s.ownerAlerts()).toEqual([]);
    expect(s.alerts.sender.sent).toEqual([]);
  });
});

describe("with the real flag constants, nothing is offered, alerted or sent", () => {
  it("the five launch flags are false in code", () => {
    expect({ SMS_TEXT_BACK_LIVE, GROWTH_SMS_ALERTS_LIVE, CALL_TRACKING_LIVE, GBP_ENABLED, REVIEW_REPLIES_LIVE }).toEqual({
      SMS_TEXT_BACK_LIVE: false,
      GROWTH_SMS_ALERTS_LIVE: false,
      CALL_TRACKING_LIVE: false,
      GBP_ENABLED: false,
      REVIEW_REPLIES_LIVE: false,
    });
  });

  for (const tier of ["growth", "command"] as const) {
    it(`${tier}: no offer, no alert, no text`, async () => {
      const s = await missedCallWorld(tier, "active", { textBack: SMS_TEXT_BACK_LIVE, alerts: GROWTH_SMS_ALERTS_LIVE, calls: CALL_TRACKING_LIVE });
      const out = await s.dial();
      expect(out.body).not.toContain("<Gather");
      await s.press1();
      expect(s.w.messaging.sent).toHaveLength(0);
      expect(s.w.sms.consentRows).toHaveLength(0);
      expect(await s.ownerAlerts()).toEqual([]);
      expect(s.ownerTexts()).toHaveLength(0);
    });
  }

  it("Growth with only the text-back flags real (alerts passed live): still no offer", async () => {
    const s = await missedCallWorld("growth", "active", { textBack: SMS_TEXT_BACK_LIVE, alerts: true, calls: CALL_TRACKING_LIVE });
    expect((await s.dial()).body).not.toContain("<Gather");
    expect(s.w.messaging.sent).toHaveLength(0);
  });
});

describe("Growth's text-back is one text, and the two flags are independent (#68-B)", () => {
  it("pressing 1 twice on the same missed call sends exactly one text-back", async () => {
    const s = await missedCallWorld("growth");
    await s.dial();
    await s.press1();
    await s.press1();
    expect(s.w.messaging.sent).toHaveLength(1);
  });

  it("text-back flag off, alerts on: the owner is still alerted once, the caller gets no offer and no text", async () => {
    const s = await missedCallWorld("growth", "active", { textBack: false, alerts: true, calls: true });
    const out = await s.dial();
    expect(out.body).not.toContain("<Gather");
    await s.press1();
    expect(s.w.messaging.sent).toHaveLength(0);
    expect(s.w.sms.consentRows).toHaveLength(0);
    expect(s.ownerTexts()).toHaveLength(1);
  });

  it("alerts flag off, text-back on: the caller gets the one text-back and the owner gets no alert", async () => {
    const s = await missedCallWorld("growth", "active", { textBack: true, alerts: false, calls: true });
    await s.dial();
    await s.press1();
    expect(s.w.messaging.sent).toHaveLength(1);
    expect(s.ownerTexts()).toHaveLength(0);
  });
});

describe("call minutes are watched whether or not texting is on (#68)", () => {
  /** A forwarded, answered call of `seconds`, ended through the real call webhook. */
  async function answeredCall(seconds: number) {
    const s = await missedCallWorld("growth", "active", { textBack: false, alerts: true, calls: true });
    const sid = callSid(41);
    const out = await s.answered(sid, seconds);
    return { s, out };
  }

  it("a 90 minute day alerts support to a spike, offers no text and sends none", async () => {
    const { s, out } = await answeredCall(90 * 60);
    expect(out.body).not.toContain("<Gather");
    await vi.waitFor(async () => expect(await s.w.sms.alerts("kent-plumbing")).toMatchObject([{ resource: "call_minutes", kind: "spike", count: 90 }]));
    expect(s.w.messaging.sent).toHaveLength(0);
  });

  it("80% of Growth's 500 minutes records the owner's usage notice", async () => {
    const { s } = await answeredCall(400 * 60);
    await vi.waitFor(async () =>
      expect(await s.w.sms.alerts("kent-plumbing")).toContainEqual(expect.objectContaining({ resource: "call_minutes", kind: "owner_80", count: 400, baseline: 500 })),
    );
  });

  it("a missed call with texting off is offered nothing", async () => {
    const s = await missedCallWorld("growth", "active", { textBack: false, alerts: true, calls: true });
    expect((await s.dial()).body).not.toContain("<Gather");
    expect(s.w.messaging.sent).toHaveLength(0);
  });
});

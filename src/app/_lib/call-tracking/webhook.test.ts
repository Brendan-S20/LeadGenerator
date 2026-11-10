import { describe, expect, it } from "vitest";
import { handleTwilioWebhook, type WebhookDeps } from "./webhook";
import { provisionSiteNumber, turnRecordingOn } from "./owner";
import { COMMAND, ENV, GROWTH, ORIGIN, OWNER_PHONE, callSid, signed, world } from "./testing";

/**
 * Issue #11 acceptance, mocked: webhooks verify Twilio's signature and reject
 * unsigned requests; a call to the number forwards to the owner's phone; each
 * call is logged with time, duration, caller, status and source. Every
 * delivery here is built and signed in the test; nothing reaches Twilio.
 */

async function setup(plan: { state: string; tier: string } = COMMAND) {
  const w = world();
  await provisionSiteNumber("alpha", COMMAND, { phone: OWNER_PHONE }, w.deps);
  const deps: WebhookDeps = {
    live: true,
    origin: ORIGIN,
    env: ENV,
    store: () => w.store,
    subscription: async () => plan as never,
    now: () => new Date("2026-11-10T15:00:00Z"),
  };
  return { ...w, deps };
}

const voice = (n = 1, from = "+12485550111") => signed("voice", { CallSid: callSid(n), To: "+16165550100", From: from });

describe("handleTwilioWebhook: refusal", () => {
  it("answers 404 with the flag off, before checking anything", async () => {
    const s = await setup();
    const out = await handleTwilioWebhook("voice", voice(), { ...s.deps, live: false });
    expect(out.status).toBe(404);
    expect(s.store.callRows).toEqual([]);
  });

  it("rejects an unsigned request with 403 and logs nothing", async () => {
    const s = await setup();
    const out = await handleTwilioWebhook("voice", { ...voice(), signature: null }, s.deps);
    expect(out).toMatchObject({ status: 403, xml: false });
    expect(s.store.callRows).toEqual([]);
  });

  it("rejects a forged signature, a tampered field, and a delivery for another account", async () => {
    const s = await setup();
    expect((await handleTwilioWebhook("voice", signed("voice", { CallSid: callSid(1), To: "+16165550100" }, { token: "wrong-token-0123456789" }), s.deps)).status).toBe(403);
    const v = voice();
    const tampered = { ...v, params: v.params.map(([k, val]) => [k, k === "To" ? "+16165550101" : val] as [string, string]) };
    expect((await handleTwilioWebhook("voice", tampered, s.deps)).status).toBe(403);
    const other = signed("voice", { AccountSid: `AC${"f".repeat(32)}`, CallSid: callSid(1), To: "+16165550100" });
    expect((await handleTwilioWebhook("voice", other, s.deps)).status).toBe(403);
    expect(s.store.callRows).toEqual([]);
  });

  it("refuses with no token or no origin configured", async () => {
    const s = await setup();
    expect((await handleTwilioWebhook("voice", voice(), { ...s.deps, env: {} })).status).toBe(403);
    expect((await handleTwilioWebhook("voice", voice(), { ...s.deps, origin: null })).status).toBe(403);
  });

  it("an unknown event is 404", async () => {
    const s = await setup();
    expect((await handleTwilioWebhook("sms", signed("sms", {}), s.deps)).status).toBe(404);
  });
});

describe("handleTwilioWebhook: a call", () => {
  it("forwards to the owner's phone showing the caller's number, records nothing, and logs the call at once", async () => {
    const s = await setup();
    const out = await handleTwilioWebhook("voice", voice(), s.deps);
    expect(out).toMatchObject({ status: 200, xml: true });
    expect(out.body).toContain(">+16165550134</Number>");
    expect(out.body).toContain('callerId="+12485550111"');
    expect(out.body).not.toContain("record=");
    expect(out.body).not.toContain("<Say>");
    expect(await s.store.calls("alpha")).toMatchObject([{ caller: "+12485550111", source: "site", status: "in_progress", startedAt: "2026-11-10T15:00:00.000Z" }]);
  });

  it("shows the tracking number when the owner chose it, or when the caller withheld theirs", async () => {
    const s = await setup();
    const withheld = await handleTwilioWebhook("voice", voice(1, "anonymous"), s.deps);
    expect(withheld.body).toContain('callerId="+16165550100"');
    const n = (await s.store.activeNumber("alpha", "site"))!;
    await s.store.setCallerIdMode("alpha", n.id, "tracking");
    const out = await handleTwilioWebhook("voice", voice(2), s.deps);
    expect(out.body).toContain('callerId="+16165550100"');
  });

  it("with recording on, plays the notice before recording", async () => {
    const s = await setup();
    await turnRecordingOn("alpha", COMMAND, { agreed: true, businessName: "Alpha", by: "owner:1" }, { store: s.store, live: true });
    const out = await handleTwilioWebhook("voice", voice(), s.deps);
    expect(out.body.indexOf("<Say>")).toBeGreaterThan(-1);
    expect(out.body.indexOf("<Say>")).toBeLessThan(out.body.indexOf("<Dial"));
    expect(out.body).toContain('record="record-from-answer-dual"');
  });

  it("rejects a call to a number no tenant holds: there is no business to forward to", async () => {
    const s = await setup();
    const stray = await handleTwilioWebhook("voice", signed("voice", { CallSid: callSid(1), To: "+16165550199" }), s.deps);
    expect(stray.body).toContain("<Reject/>");
  });

  it("also forwards untracked when the delivery has no call SID, or a step after the number lookup fails (#12, PR #158)", async () => {
    const s = await setup();
    const noSid = signed("voice", { To: (await s.store.activeNumber("alpha", "site"))!.e164, From: "+12485550111" });
    const a = await handleTwilioWebhook("voice", noSid, s.deps);
    expect(a.body).toContain("<Number>+16165550134</Number></Dial>");
    expect(a.body).not.toContain("<Reject/>");
    // A step after the number lookup throws outright (not a rejected promise): the catch still forwards.
    const b = await handleTwilioWebhook("voice", voice(), { ...s.deps, subscription: () => { throw new Error("sync"); } });
    expect(b.body).toContain("<Number>+16165550134</Number></Dial>");
    expect(b.body).not.toMatch(/record=|<Say>|machineDetection|action=/);
    expect(s.store.callRows).toEqual([]);
  });

  it("the dial and machine detection callbacks finish the row: answered, voicemail, missed", async () => {
    const s = await setup();
    for (const n of [1, 2, 3]) await handleTwilioWebhook("voice", voice(n), s.deps);
    await handleTwilioWebhook("dial", signed("dial", { CallSid: callSid(1), DialCallStatus: "completed", DialCallDuration: "95" }), s.deps);
    await handleTwilioWebhook("amd", signed("amd", { CallSid: callSid(91), ParentCallSid: callSid(1), AnsweredBy: "human" }), s.deps);
    await handleTwilioWebhook("amd", signed("amd", { CallSid: callSid(92), ParentCallSid: callSid(2), AnsweredBy: "machine_start" }), s.deps);
    await handleTwilioWebhook("dial", signed("dial", { CallSid: callSid(2), DialCallStatus: "completed", DialCallDuration: "20" }), s.deps);
    const hang = await handleTwilioWebhook("dial", signed("dial", { CallSid: callSid(3), DialCallStatus: "no-answer", DialCallDuration: "0" }), s.deps);
    expect(hang.body).toContain("<Hangup/>");
    const rows = Object.fromEntries((await s.store.calls("alpha")).map((r) => [r.providerCallSid, r]));
    expect(rows[callSid(1)]).toMatchObject({ status: "answered", durationSeconds: 95 });
    expect(rows[callSid(2)]).toMatchObject({ status: "voicemail", durationSeconds: 20 });
    expect(rows[callSid(3)]).toMatchObject({ status: "missed", durationSeconds: 0 });
  });

  it("a tracked call rings the business's current confirmed phone when it has changed since the number was bought", async () => {
    const s = await setup();
    const out = await handleTwilioWebhook("voice", voice(), { ...s.deps, ownerPhone: async () => "(616) 555-0177" });
    expect(out.body).toContain(">+16165550177</Number>");
    expect(out.body).toContain("machineDetection");
    expect(await s.store.calls("alpha")).toHaveLength(1);
  });

  it("a repeated delivery logs the call once", async () => {
    const s = await setup();
    await handleTwilioWebhook("voice", voice(), s.deps);
    await handleTwilioWebhook("voice", voice(), s.deps);
    expect(await s.store.calls("alpha")).toHaveLength(1);
  });

  it("a failed log write still forwards the caller", async () => {
    const s = await setup();
    const store = { ...s.store, recordCallStart: async () => { throw new Error("db down"); } };
    const out = await handleTwilioWebhook("voice", voice(), { ...s.deps, store: () => store });
    expect(out.body).toContain(">+16165550134</Number>");
  });
});

/**
 * Callers are never dropped. When a tenant's plan no longer includes call
 * tracking, the live number still forwards straight to the business's real
 * number: no log row, no recording, no notice, no callbacks.
 */
describe("handleTwilioWebhook: plan no longer includes call tracking", () => {
  function expectPassThrough(body: string, forwardTo: string) {
    expect(body).toContain(`>${forwardTo}</Number>`);
    expect(body).not.toContain("<Reject/>");
    expect(body).not.toContain("record=");
    expect(body).not.toContain("<Say>");
    expect(body).not.toContain("machineDetection");
    expect(body).not.toContain("action=");
  }

  it("downgrade: a Growth tenant's caller gets through to the business, unlogged", async () => {
    const s = await setup(GROWTH);
    const out = await handleTwilioWebhook("voice", voice(), s.deps);
    expect(out).toMatchObject({ status: 200, xml: true });
    expectPassThrough(out.body, "+16165550134");
    expect(out.body).toContain('callerId="+12485550111"');
    expect(s.store.callRows).toEqual([]);
  });

  it("cancel: a canceled Command tenant's caller gets through, unlogged and unrecorded even with recording on", async () => {
    const s = await setup({ state: "canceled", tier: "command" });
    await turnRecordingOn("alpha", COMMAND, { agreed: true, businessName: "Alpha", by: "owner:1" }, { store: s.store, live: true });
    const out = await handleTwilioWebhook("voice", voice(), s.deps);
    expectPassThrough(out.body, "+16165550134");
    expect(s.store.callRows).toEqual([]);
  });

  it("lapsed: past_due still includes call tracking (its site keeps serving), so the call is tracked and forwarded", async () => {
    const s = await setup({ state: "past_due", tier: "command" });
    const out = await handleTwilioWebhook("voice", voice(), s.deps);
    expect(out.body).toContain(">+16165550134</Number>");
    expect(out.body).toContain("machineDetection");
    expect(await s.store.calls("alpha")).toHaveLength(1);
  });

  it("a plan that is gone, or cannot be read, still gets the caller through", async () => {
    const none = await setup({ state: "none", tier: null as never });
    expectPassThrough((await handleTwilioWebhook("voice", voice(), none.deps)).body, "+16165550134");
    const broken = await setup();
    const out = await handleTwilioWebhook("voice", voice(), { ...broken.deps, subscription: async () => { throw new Error("db down"); } });
    expectPassThrough(out.body, "+16165550134");
    expect(broken.store.callRows).toEqual([]);
  });

  it("forwards to the business's current confirmed phone when it has changed since the number was bought", async () => {
    const s = await setup(GROWTH);
    const out = await handleTwilioWebhook("voice", voice(), { ...s.deps, ownerPhone: async () => "(616) 555-0177" });
    expectPassThrough(out.body, "+16165550177");
  });

  it("a withheld caller shows the tracking number", async () => {
    const s = await setup(GROWTH);
    const out = await handleTwilioWebhook("voice", voice(1, "anonymous"), s.deps);
    expect(out.body).toContain('callerId="+16165550100"');
  });

  it("the dial and machine detection callbacks for an untracked call change nothing", async () => {
    const s = await setup(GROWTH);
    await handleTwilioWebhook("voice", voice(), s.deps);
    await handleTwilioWebhook("dial", signed("dial", { CallSid: callSid(1), DialCallStatus: "completed", DialCallDuration: "30" }), s.deps);
    expect(s.store.callRows).toEqual([]);
  });
});

describe("end to end against real Twilio", () => {
  // Stubbed until Twilio credentials exist. Vercel has no Twilio variables in
  // Production or Preview (issue #11, Oct 24), and this suite never calls the
  // real Twilio API. Brendan's live check: buy a number for a test tenant,
  // call it, confirm the owner's phone rings and the call is in /account
  // within a minute with time, duration, caller, status and source.
  it.skip("a test tenant gets a number; a call to it rings the owner's phone and shows in the log within a minute (needs live Twilio credentials)", () => {});
});

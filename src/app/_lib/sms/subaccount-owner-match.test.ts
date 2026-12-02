import { describe, expect, it } from "vitest";
import { numberServesAccount } from "@/app/_lib/call-tracking/number-owner";
import { handleTwilioWebhook, type WebhookDeps } from "@/app/_lib/call-tracking/webhook";
import { callSid } from "@/app/_lib/call-tracking/testing";
import type { TrackingNumberRow } from "@/lib/providers/db/call-tracking";
import { memorySms } from "@/lib/providers/db/sms";
import { BUSINESS, CUSTOMER, ENV, MAIN_SID, messageSid, OWNER, signedSms, smsWorld, SUB_SID, SUB_TOKEN } from "./testing";
import { missedCallConsentText } from "./copy";
import { handleInboundSms, handleTextBackKeypress, onDialEnded } from "./webhook";

/**
 * Issue #12 / #68: a tracking number is acted on only for its own client's
 * account. A number filed under one client but sitting in another client's
 * Twilio subaccount is refused, even on a delivery that client's subaccount
 * signed correctly. Every delivery is built and signed here; nothing reaches Twilio.
 */

const RIVAL_SUB = `AC${"d".repeat(32)}`;
const RIVAL_TOKEN = "rival-sub-token-0123456789ab";
const AT = new Date("2026-11-01T00:00:00Z");

/** kent-plumbing's number filed under kent, but sitting in rival-roofing's open subaccount. */
async function mismatchedWorld() {
  const w = await smsWorld();
  const number = await w.calls.saveNumber("kent-plumbing", {
    source: "gbp",
    e164: "+16165550199",
    providerSid: `PN${"9".repeat(32)}`,
    providerAccount: RIVAL_SUB,
    forwardTo: OWNER,
    at: AT,
  });
  await w.sms.createAccount("rival-roofing", { subaccountSid: RIVAL_SUB, at: AT });
  const deps = { ...w.deps, subaccountToken: (sid: string) => (sid === SUB_SID ? SUB_TOKEN : sid === RIVAL_SUB ? RIVAL_TOKEN : null) };
  return { ...w, deps, mismatched: number };
}

const row = (over: Partial<TrackingNumberRow>): TrackingNumberRow =>
  ({ id: "n1", slug: "kent-plumbing", providerAccount: SUB_SID, ...over }) as TrackingNumberRow;

describe("numberServesAccount", () => {
  const sms = memorySms();
  const ready = Promise.all([
    sms.createAccount("kent-plumbing", { subaccountSid: SUB_SID, at: AT }),
    sms.createAccount("rival-roofing", { subaccountSid: RIVAL_SUB, at: AT }),
  ]);
  const owner = (sid: string) => sms.accountBySubaccount(sid);

  it("serves a number in its own client's open subaccount, and a main-account number", async () => {
    await ready;
    expect(await numberServesAccount(row({}), SUB_SID, ENV, owner)).toBe(true);
    expect(await numberServesAccount(row({ providerAccount: MAIN_SID }), MAIN_SID, ENV, undefined)).toBe(true);
  });

  it("refuses a number filed under one client but sitting in another client's subaccount", async () => {
    await ready;
    expect(await numberServesAccount(row({ providerAccount: RIVAL_SUB }), RIVAL_SUB, ENV, owner)).toBe(false);
  });

  it("refuses a signer other than the number's account, no signer, no lookup, an unknown, closed or unreadable subaccount", async () => {
    await ready;
    expect(await numberServesAccount(row({}), RIVAL_SUB, ENV, owner)).toBe(false);
    expect(await numberServesAccount(row({}), null, ENV, owner)).toBe(false);
    expect(await numberServesAccount(row({}), SUB_SID, ENV, undefined)).toBe(false);
    expect(await numberServesAccount(row({ providerAccount: `AC${"e".repeat(32)}` }), `AC${"e".repeat(32)}`, ENV, owner)).toBe(false);
    const closed = memorySms();
    await closed.createAccount("kent-plumbing", { subaccountSid: SUB_SID, at: AT });
    await closed.closeAccount("kent-plumbing", new Date("2026-11-03T00:00:00Z"));
    expect(await numberServesAccount(row({}), SUB_SID, ENV, (sid) => closed.accountBySubaccount(sid))).toBe(false);
    expect(await numberServesAccount(row({}), SUB_SID, ENV, () => Promise.reject(new Error("db down")))).toBe(false);
  });
});

describe("texting routes refuse a number in another client's subaccount", () => {
  it("an inbound text, correctly signed by the other client's subaccount, records nothing and answers nothing", async () => {
    const w = await mismatchedWorld();
    const req = signedSms("sms", { MessageSid: messageSid(1), From: CUSTOMER, To: w.mismatched.e164, Body: "hi" }, { account: RIVAL_SUB, token: RIVAL_TOKEN });
    const out = await handleInboundSms(req, w.deps);
    expect(out.status).toBe(200);
    expect(out.body).not.toContain("<Message>");
    expect(w.sms.messageRows).toHaveLength(0);
    expect(w.sms.consentRows).toHaveLength(0);
    expect(w.notifier.notices).toHaveLength(0);
  });

  it("a STOP on that number records no consent change for either client", async () => {
    const w = await mismatchedWorld();
    const req = signedSms("sms", { MessageSid: messageSid(2), From: CUSTOMER, To: w.mismatched.e164, Body: "STOP" }, { account: RIVAL_SUB, token: RIVAL_TOKEN });
    await handleInboundSms(req, w.deps);
    expect(w.sms.consentRows).toHaveLength(0);
  });

  it("a text-back keypress on that number sends nothing", async () => {
    const w = await mismatchedWorld();
    const req = signedSms("textback", { Digits: "1", From: CUSTOMER, To: w.mismatched.e164 }, { account: RIVAL_SUB, token: RIVAL_TOKEN });
    const out = await handleTextBackKeypress(req, w.deps);
    expect(out.status).toBe(200);
    expect(w.messaging.sent).toHaveLength(0);
    expect(w.sms.consentRows).toHaveLength(0);
  });

  it("the client's own number in its own subaccount still works", async () => {
    const w = await mismatchedWorld();
    const out = await handleInboundSms(signedSms("sms", { MessageSid: messageSid(3), From: CUSTOMER, To: BUSINESS, Body: "hi" }), w.deps);
    expect(out.status).toBe(200);
    expect(w.sms.messageRows).toHaveLength(1);
  });
});

describe("call route refuses a number in another client's subaccount", () => {
  async function callWorld() {
    const w = await mismatchedWorld();
    const deps: WebhookDeps = {
      live: true,
      origin: w.deps.origin,
      env: ENV,
      store: () => w.calls,
      subscription: async () => ({ state: "active", tier: "command" }) as never,
      ownerPhone: async () => OWNER,
      now: () => new Date("2026-11-10T15:00:00Z"),
      subaccountToken: w.deps.subaccountToken,
      subaccountOwner: (sid) => w.sms.accountBySubaccount(sid),
    };
    return { ...w, deps };
  }

  it("a call, correctly signed by the other client's subaccount, is rejected and not logged", async () => {
    const w = await callWorld();
    const req = signedSms("voice", { CallSid: callSid(1), To: w.mismatched.e164, From: CUSTOMER }, { account: RIVAL_SUB, token: RIVAL_TOKEN });
    const out = await handleTwilioWebhook("voice", req, w.deps);
    expect(out.status).toBe(200);
    expect(out.body).toContain("<Reject");
    expect(await w.calls.calls("kent-plumbing")).toHaveLength(0);
  });

  it("without the owner lookup a subaccount number is rejected; with it the client's own number forwards", async () => {
    const w = await callWorld();
    const own = signedSms("voice", { CallSid: callSid(2), To: BUSINESS, From: CUSTOMER });
    expect((await handleTwilioWebhook("voice", own, { ...w.deps, subaccountOwner: undefined })).body).toContain("<Reject");
    const out = await handleTwilioWebhook("voice", own, w.deps);
    expect(out.body).toContain("<Dial");
    expect(await w.calls.calls("kent-plumbing")).toHaveLength(1);
  });
});

describe("missed-call text offer refuses a number in another client's subaccount", () => {
  /** A missed call logged on `number`, and the dial callback wired to the real `onDialEnded` through a spy. */
  async function dialWorld(onNumber: "mismatched" | "own") {
    const w = await mismatchedWorld();
    const number = onNumber === "mismatched" ? w.mismatched : w.number;
    const sid = callSid(onNumber === "mismatched" ? 7 : 8);
    await w.calls.recordCallStart(number, { providerCallSid: sid, caller: CUSTOMER, at: w.deps.now!() });
    const offered: string[] = [];
    const deps: WebhookDeps = {
      live: true,
      origin: w.deps.origin,
      env: ENV,
      store: () => w.calls,
      subaccountToken: w.deps.subaccountToken,
      subaccountOwner: (s) => w.sms.accountBySubaccount(s),
      onDialEnded: (call, n) => {
        offered.push(n.id);
        return onDialEnded(call, n, w.deps);
      },
    };
    const params = { CallSid: sid, To: number.e164, From: CUSTOMER, DialCallStatus: "no-answer", DialCallDuration: "0" };
    return { w, deps, params, offered };
  }

  it("a missed call on that number, correctly signed by the other client's subaccount, gets no offer and nothing is sent or recorded", async () => {
    const { w, deps, params, offered } = await dialWorld("mismatched");
    const out = await handleTwilioWebhook("dial", signedSms("dial", params, { account: RIVAL_SUB, token: RIVAL_TOKEN }), deps);
    expect(out.status).toBe(200);
    expect(out.body).not.toContain("<Gather");
    expect(out.body).not.toContain("/textback");
    expect(out.body).not.toContain(missedCallConsentText(w.tenant.businessName));
    expect(offered).toHaveLength(0);
    expect(w.messaging.sent).toHaveLength(0);
    expect(w.sms.messageRows).toHaveLength(0);
    expect(w.sms.consentRows).toHaveLength(0);
    expect(w.notifier.notices).toHaveLength(0);
    for (const slug of ["kent-plumbing", "rival-roofing"]) expect(await w.sms.messages(slug)).toHaveLength(0);
  });

  it("the same missed call signed by kent's own subaccount (wrong signer for that number) also gets no offer", async () => {
    const { w, deps, params, offered } = await dialWorld("mismatched");
    const out = await handleTwilioWebhook("dial", signedSms("dial", params), deps);
    expect(out.body).not.toContain("<Gather");
    expect(offered).toHaveLength(0);
    expect(w.messaging.sent).toHaveLength(0);
  });

  it("control: the client's own number in its own subaccount is still offered a text, and nothing is sent", async () => {
    const { w, deps, params, offered } = await dialWorld("own");
    const out = await handleTwilioWebhook("dial", signedSms("dial", params), deps);
    expect(out.body).toContain("<Gather");
    expect(out.body).toContain("/textback");
    expect(offered).toEqual([w.number.id]);
    expect(w.messaging.sent).toHaveLength(0);
  });
});

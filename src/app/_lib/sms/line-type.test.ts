import { describe, expect, it } from "vitest";
import { callSid } from "@/app/_lib/call-tracking/testing";
import { SMS_LINE_LOOKUP_LIVE } from "./flag";
import { fakeLineTypes, lineTypeOf, unwiredLineTypeLookup, type LineTypeLookup } from "./line-type";
import { smsDeps, lineTypeLookup } from "./wiring";
import { BUSINESS, CUSTOMER, signedSms, smsWorld } from "./testing";
import { sendText } from "./send";
import { handleTextBackKeypress, textBackOffer } from "./webhook";

/**
 * Issue #68 / #12: a missed-call text-back goes only to a mobile line.
 * Fake sender and fake lookup throughout: no Twilio, no Lookup call, no text.
 */

async function missedRow(w: Awaited<ReturnType<typeof smsWorld>>, n: number) {
  await w.calls.recordCallStart(w.number, { providerCallSid: callSid(n), caller: CUSTOMER, at: w.deps.now!() });
  return (await w.calls.applyCallEvent(callSid(n), { dialStatus: "no-answer", durationSeconds: 0 }))!;
}
const press1 = (w: Awaited<ReturnType<typeof smsWorld>>) => handleTextBackKeypress(signedSms("textback", { Digits: "1", From: CUSTOMER, To: BUSINESS }), w.deps);

describe("line-type lookup", () => {
  it("the unwired default says unknown, and an absent lookup is the same", async () => {
    expect(await unwiredLineTypeLookup.lookup(CUSTOMER as never)).toBe("unknown");
    expect(await lineTypeOf(CUSTOMER as never, undefined)).toBe("unknown");
  });

  it("a throw or an odd answer is unknown", async () => {
    const boom: LineTypeLookup = { lookup: async () => { throw new Error("lookup down"); } };
    const odd = { lookup: async () => "fax" } as unknown as LineTypeLookup;
    expect(await lineTypeOf(CUSTOMER as never, boom)).toBe("unknown");
    expect(await lineTypeOf(CUSTOMER as never, odd)).toBe("unknown");
  });

  it("production wiring leaves the lookup unwired while its flag is off", async () => {
    expect(SMS_LINE_LOOKUP_LIVE).toBe(false);
    expect(smsDeps().lineType).toBe(unwiredLineTypeLookup);
    expect(lineTypeLookup(true)).not.toBe(unwiredLineTypeLookup);
  });
});

describe("text-back line types", () => {
  it("a mobile caller with every gate open gets exactly one simulated send", async () => {
    const w = await smsWorld();
    expect(await textBackOffer(await missedRow(w, 1), w.number, w.deps)).toContain("<Gather");
    await press1(w);
    expect(w.messaging.sent).toHaveLength(1);
    expect(w.messaging.sent[0]!.to).toBe(CUSTOMER);
  });

  it.each(["landline", "voip", "unknown"] as const)("a %s caller is not offered a text and gets nothing", async (type) => {
    const w = await smsWorld();
    const deps = { ...w.deps, lineType: fakeLineTypes({ [CUSTOMER]: type }) };
    expect(await textBackOffer(await missedRow(w, 2), w.number, deps)).toBeNull();
    await sendText(w.tenant, { to: CUSTOMER, body: "Sorry we missed you.", kind: "text_back" }, deps);
    await w.sms.appendConsent("kent-plumbing", { phone: CUSTOMER, event: "opt_in", source: "call_keypress", evidence: "x", promptVersion: "d".repeat(64), at: w.deps.now!() });
    expect(await sendText(w.tenant, { to: CUSTOMER, body: "Sorry we missed you.", kind: "text_back" }, deps)).toEqual({ ok: false, reason: "line_type" });
    expect(w.messaging.sent).toHaveLength(0);
  });

  it("a landline that presses 1 anyway is told it was not sent, and nothing leaves", async () => {
    const w2 = await smsWorld();
    const deps = { ...w2.deps, lineType: fakeLineTypes({ [CUSTOMER]: "landline" }) };
    const answer = await handleTextBackKeypress(signedSms("textback", { Digits: "1", From: CUSTOMER, To: BUSINESS }), deps);
    expect(answer.status).toBe(200);
    expect(w2.messaging.sent).toHaveLength(0);
  });

  it("a lookup that throws gets nothing", async () => {
    const w = await smsWorld();
    const deps = { ...w.deps, lineType: { lookup: async () => { throw new Error("lookup down"); } } as LineTypeLookup };
    expect(await textBackOffer(await missedRow(w, 3), w.number, deps)).toBeNull();
    await w.sms.appendConsent("kent-plumbing", { phone: CUSTOMER, event: "opt_in", source: "call_keypress", evidence: "x", promptVersion: "d".repeat(64), at: w.deps.now!() });
    expect(await sendText(w.tenant, { to: CUSTOMER, body: "Sorry.", kind: "text_back" }, deps)).toEqual({ ok: false, reason: "line_type" });
    expect(w.messaging.sent).toHaveLength(0);
  });

  it("a suppressed mobile number gets nothing, from the offer and from the send", async () => {
    const w = await smsWorld();
    await w.sms.appendConsent("kent-plumbing", { phone: CUSTOMER, event: "opt_out", source: "keyword_stop", evidence: "STOP", at: w.deps.now!() });
    expect(await textBackOffer(await missedRow(w, 4), w.number, w.deps)).toBeNull();
    await press1(w);
    expect(await sendText(w.tenant, { to: CUSTOMER, body: "Hello", kind: "text_back" }, w.deps)).toEqual({ ok: false, reason: "suppressed" });
    expect(w.messaging.sent).toHaveLength(0);
  });
});

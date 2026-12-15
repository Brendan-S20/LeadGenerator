import { describe, expect, it } from "vitest";
import { callSid } from "@/app/_lib/call-tracking/testing";
import { SMS_LINE_LOOKUP_LIVE } from "./flag";
import { fakeLineTypes, lineTypeOf, unwiredLineTypeLookup, type LineTypeLookup } from "./line-type";
import { smsDeps, lineTypeLookup } from "./wiring";
import { BUSINESS, CUSTOMER, signedSms, smsWorld } from "./testing";
import { sendText } from "./send";
import { twilioLineType } from "@/lib/providers/telephony";
import { memoryLookupCap, reserveLookup, LOOKUPS_PER_BUSINESS_PER_DAY } from "./lookup-cap";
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
    expect(await unwiredLineTypeLookup.lookup(CUSTOMER as never, "kent-plumbing")).toBe("unknown");
    expect(await lineTypeOf(CUSTOMER as never, undefined, "kent-plumbing")).toBe("unknown");
  });

  it("a throw or an odd answer is unknown", async () => {
    const boom: LineTypeLookup = { lookup: async () => { throw new Error("lookup down"); } };
    const odd = { lookup: async () => "fax" } as unknown as LineTypeLookup;
    expect(await lineTypeOf(CUSTOMER as never, boom, "kent-plumbing")).toBe("unknown");
    expect(await lineTypeOf(CUSTOMER as never, odd, "kent-plumbing")).toBe("unknown");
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

describe("both callers go through the lookup cap", () => {
  const ENV = { TWILIO_ACCOUNT_SID: "AC" + "a".repeat(32), TWILIO_AUTH_TOKEN: "fake-main-token-0123456789" };
  function capped(store = memoryLookupCap()) {
    const urls: string[] = [];
    const fetch = async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify({ line_type_intelligence: { type: "mobile" } }), { status: 200 });
    };
    const slugs: string[] = [];
    const lookup = twilioLineType({
      live: true,
      env: ENV,
      fetch,
      reserve: (slug) => {
        slugs.push(slug);
        return reserveLookup(slug, { store: () => store });
      },
    });
    return { urls, slugs, lookup };
  }

  it("the offer and the send each reserve a slot for the tenant slug before asking", async () => {
    const w = await smsWorld();
    const c = capped();
    // Two lookups in one process share the remembered answer, so only the first reserves.
    const deps = { ...w.deps, lineType: c.lookup };
    expect(await textBackOffer(await missedRow(w, 5), w.number, deps)).toContain("<Gather");
    expect(c.slugs).toEqual(["kent-plumbing"]);
    expect(c.urls).toHaveLength(1);
  });

  it("the send path reserves too, and a different process (fresh memory) reserves again", async () => {
    const w = await smsWorld();
    await w.sms.appendConsent("kent-plumbing", { phone: CUSTOMER, event: "opt_in", source: "call_keypress", evidence: "x", promptVersion: "d".repeat(64), at: w.deps.now!() });
    const shared = memoryLookupCap();
    const a = capped(shared);
    const b = capped(shared);
    await textBackOffer(await missedRow(w, 6), w.number, { ...w.deps, lineType: a.lookup });
    expect((await sendText(w.tenant, { to: CUSTOMER, body: "Sorry we missed you.", kind: "text_back" }, { ...w.deps, lineType: b.lookup })).ok).toBe(true);
    expect(a.slugs).toEqual(["kent-plumbing"]);
    expect(b.slugs).toEqual(["kent-plumbing"]);
    expect(a.urls.length + b.urls.length).toBe(2);
  });

  it("with the cap spent the offer and the send get nothing and Twilio is never asked", async () => {
    const w = await smsWorld();
    await w.sms.appendConsent("kent-plumbing", { phone: CUSTOMER, event: "opt_in", source: "call_keypress", evidence: "x", promptVersion: "d".repeat(64), at: w.deps.now!() });
    const store = memoryLookupCap();
    for (let i = 0; i < LOOKUPS_PER_BUSINESS_PER_DAY; i += 1) await reserveLookup("kent-plumbing", { store: () => store });
    const c = capped(store);
    const deps = { ...w.deps, lineType: c.lookup };
    expect(await textBackOffer(await missedRow(w, 7), w.number, deps)).toBeNull();
    expect(await sendText(w.tenant, { to: CUSTOMER, body: "Sorry.", kind: "text_back" }, deps)).toEqual({ ok: false, reason: "line_type" });
    expect(c.urls).toEqual([]);
    expect(w.messaging.sent).toHaveLength(0);
  });

  it("the real wiring's lookup is built with the cap (reserve is required by the type)", () => {
    expect(lineTypeLookup(true)).not.toBe(unwiredLineTypeLookup);
    expect(lineTypeLookup(false)).toBe(unwiredLineTypeLookup);
  });
});

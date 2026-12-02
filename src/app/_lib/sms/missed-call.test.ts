import { describe, expect, it } from "vitest";
import { SMS_LINES, TENANT_LEGAL_COPY } from "@/app/_lib/legal/tenant";
import { callSid } from "@/app/_lib/call-tracking/testing";
import * as missedCall from "./missed-call";
import { handleMissedCallKeypress, missedCallConsentText, offerMissedCallText, TEXT_BACK_DISCLOSURE, textBackBody } from "./missed-call";
import { BUSINESS, CUSTOMER, signedSms, smsWorld } from "./testing";

describe("the consent wording is the repo's texting terms, word for word", () => {
  it("the disclosure is the client /terms page's line, from the same constants", () => {
    expect(TEXT_BACK_DISCLOSURE).toBe(`${SMS_LINES.TEXT_BACK_FREQUENCY} ${SMS_LINES.RATES} ${SMS_LINES.HELP_STOP}`);
    expect(TEXT_BACK_DISCLOSURE).toBe("How often depends on the conversation. Msg & data rates may apply. Reply HELP for help. Reply STOP to opt out.");
  });

  it("the offer uses the /privacy and /terms phrase for it, then the disclosure", () => {
    const text = missedCallConsentText("Kent Plumbing");
    expect(text).toBe(
      "Sorry we missed your call. Press 1 to get one text from Kent Plumbing at the number you called from. How often depends on the conversation. Msg & data rates may apply. Reply HELP for help. Reply STOP to opt out.",
    );
    const phrase = "press 1 to get one text from Kent Plumbing at the number you called from";
    expect(TENANT_LEGAL_COPY.PRIVACY_TEXTS.replaceAll("{business}", "Kent Plumbing")).toContain(phrase);
    expect(text.toLowerCase()).toContain(phrase.toLowerCase());
    expect(TENANT_LEGAL_COPY.TERMS_P1).toContain("press 1 to get one text from us at the number you called from");
  });

  it("the text-back always ends with the disclosure, once", () => {
    expect(textBackBody("Hi, this is Kent Plumbing.")).toBe(`Hi, this is Kent Plumbing. ${TEXT_BACK_DISCLOSURE}`);
    expect(textBackBody(`Hi. ${TEXT_BACK_DISCLOSURE}`)).toBe(`Hi. ${TEXT_BACK_DISCLOSURE}`);
  });
});

describe("the missed-call module", () => {
  it("is the public surface #157 calls", () => {
    for (const name of ["missedCallConsentText", "offerMissedCallText", "handleMissedCallKeypress", "onDialEnded", "sendText", "recipientInQuietHours"]) {
      expect(typeof (missedCall as Record<string, unknown>)[name]).toBe("function");
    }
  });

  it("the spoken offer is the consent text, and the keypress stores it verbatim as the consent's evidence", async () => {
    const w = await smsWorld();
    await w.calls.recordCallStart(w.number, { providerCallSid: callSid(1), caller: CUSTOMER, at: w.deps.now!() });
    const row = (await w.calls.applyCallEvent(callSid(1), { dialStatus: "no-answer", durationSeconds: 0 }))!;
    const twiml = await offerMissedCallText(row, w.number, w.deps);
    expect(twiml).toContain("<Say>Sorry we missed your call. Press 1 to get one text from Kent Plumbing at the number you called from.");
    await handleMissedCallKeypress(signedSms("textback", { Digits: "1", From: CUSTOMER, To: BUSINESS }), w.deps);
    const consent = await w.sms.latestConsent("kent-plumbing", CUSTOMER);
    expect(consent).toMatchObject({ event: "opt_in", source: "call_keypress", evidence: missedCallConsentText("Kent Plumbing") });
    expect(w.messaging.sent[0]!.body.endsWith(TEXT_BACK_DISCLOSURE)).toBe(true);
  });

  it("the default gate offers Growth (#68); a caller's own gate and flag still override it", async () => {
    const w = await smsWorld();
    const plan = (tier: "growth" | "foundation") => ({ ...w.tenant, subscription: { ...w.tenant.subscription, tier } });
    await w.calls.recordCallStart(w.number, { providerCallSid: callSid(2), caller: CUSTOMER, at: w.deps.now!() });
    const row = (await w.calls.applyCallEvent(callSid(2), { dialStatus: "no-answer", durationSeconds: 0 }))!;
    expect(await offerMissedCallText(row, w.number, { ...w.deps, tenant: async () => plan("growth") })).toContain("<Gather");
    expect(await offerMissedCallText(row, w.number, { ...w.deps, tenant: async () => plan("foundation") })).toBeNull();
    const noneGate = () => false;
    expect(await offerMissedCallText(row, w.number, { ...w.deps, tenant: async () => plan("growth"), allows: noneGate })).toBeNull();
    expect(await offerMissedCallText(row, w.number, { ...w.deps, tenant: async () => plan("growth"), live: false })).toBeNull();
  });
});

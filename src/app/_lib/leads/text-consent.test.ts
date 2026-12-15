import { describe, expect, it, vi } from "vitest";
import { SMS_CONSENT_CONFIRM, consentConfirmText } from "@/app/_lib/sms/consent-confirm";
import { sendText } from "@/app/_lib/sms/send";
import { BUSINESS, CUSTOMER, DAYTIME, messageSid, NIGHT, signedSms, smsWorld } from "@/app/_lib/sms/testing";
import { handleInboundSms } from "@/app/_lib/sms/webhook";
import {
  defaultTextConsentDeps,
  recordFormTextConsent,
  SMS_FORM_CONSENT_LIVE,
  SMS_FORM_CONSENT_WORDING_APPROVED,
  textConsentWords,
  withTextConsentBox,
  type TextConsentDeps,
} from "./text-consent";

const SLUG = "kent-plumbing";
const CONFIRM = { approved: true, body: (business: string) => `${business}: reply YES to confirm.` };

async function world(over: Partial<TextConsentDeps> = {}) {
  const w = await smsWorld();
  const send = { ...w.deps, confirm: CONFIRM };
  const deps: TextConsentDeps = { formLive: true, wordingApproved: true, allows: async () => true, sms: () => send, tenant: w.deps.tenant, ...over };
  return { ...w, send, consent: deps, tick: (at: Date = DAYTIME, phone = "(616) 555-0177") => recordFormTextConsent(SLUG, { phone, words: "may text", at }, deps) };
}

describe("quote form text consent (#68)", () => {
  it("ships off: every switch is false", () => {
    expect([SMS_FORM_CONSENT_LIVE, SMS_FORM_CONSENT_WORDING_APPROVED, SMS_CONSENT_CONFIRM.approved]).toEqual([false, false, false]);
    expect(defaultTextConsentDeps()).toMatchObject({ formLive: false, wordingApproved: false });
  });

  it("carries the words Brendan approved on Dec 15, 2026, exactly", async () => {
    expect(await textConsentWords(SLUG, "Kent Plumbing", (await world()).consent)).toBe(
      "Text me about this request. I agree that Kent Plumbing may send text messages to the number above about my request. We will first text you to confirm: reply YES. Message frequency varies. Message and data rates may apply. Reply STOP to opt out, HELP for help. Agreeing is not required to send this request.",
    );
    expect(SMS_CONSENT_CONFIRM.body("Kent Plumbing")).toBe(
      "Kent Plumbing: Reply YES to get texts about the quote request made with this number. Msg frequency varies. Msg & data rates may apply. Reply STOP to opt out, HELP for help. If this wasn't you, ignore this.",
    );
  });

  it("shows no box while either flag is off, and reads no plan", async () => {
    for (const over of [{ formLive: false }, { wordingApproved: false }]) {
      const allows = vi.fn(async () => true);
      expect(await textConsentWords(SLUG, "Kent", (await world({ ...over, allows })).consent)).toBeNull();
      expect(allows).not.toHaveBeenCalled();
    }
    expect(await textConsentWords(SLUG, "Kent", (await world({ allows: async () => false })).consent)).toBeNull();
  });

  it("adds one unticked, escaped box above the button", () => {
    const out = withTextConsentBox('<form><button type="submit" class="nl-send">Send Request</button></form>', 'A & <B> may text');
    expect(out).toContain('<input type="checkbox" name="text_consent" value="yes"> A &amp; &lt;B&gt; may text</label><button');
    expect(out).not.toContain("checked");
  });

  it("cannot send the confirmation as built, and a placeholder is refused even if switched on", async () => {
    expect(consentConfirmText("Kent", SMS_CONSENT_CONFIRM)).toBeNull();
    expect(consentConfirmText("Kent", { approved: true, body: () => "PLACEHOLDER: words" })).toBeNull();
    const w = await world();
    w.send.confirm = SMS_CONSENT_CONFIRM;
    expect(await w.tick()).toBe("not_sendable");
    expect(w.messaging.sent).toEqual([]);
    expect(await w.sms.consentEvents(SLUG)).toEqual([]);
  });

  it("records a tick as pending, asks once, and sends a pending number nothing else", async () => {
    const w = await world();
    expect(await w.tick()).toBe("asked");
    expect(await w.tick()).toBe("already_known");
    expect(await w.sms.latestConsent(SLUG, CUSTOMER)).toMatchObject({ event: "opt_in_pending", source: "quote_form", evidence: "may text" });
    for (const kind of ["reply", "text_back", "consent_request"] as const) {
      expect((await sendText(w.tenant, { to: CUSTOMER, body: CONFIRM.body("Kent Plumbing"), kind }, w.send)).ok).toBe(false);
    }
    expect(w.messaging.sent.map((m) => [m.to, m.body])).toEqual([[CUSTOMER, "Kent Plumbing: reply YES to confirm."]]);
  });

  it("two submissions at once ask once", async () => {
    const w = await world();
    expect((await Promise.all([w.tick(), w.tick()])).sort()).toEqual(["already_known", "asked"]);
    expect(w.messaging.sent).toHaveLength(1);
  });

  it("only the number's own YES confirms it", async () => {
    const w = await world();
    await w.tick();
    await handleInboundSms(signedSms("sms", { To: BUSINESS, From: CUSTOMER, Body: "YES", MessageSid: messageSid(1) }), w.send);
    expect(await w.sms.latestConsent(SLUG, CUSTOMER)).toMatchObject({ event: "opt_in", source: "keyword_start" });
    expect((await sendText(w.tenant, { to: CUSTOMER, body: "On our way.", kind: "reply" }, w.send)).ok).toBe(true);
  });

  it("a text from the pending number that is not YES does not open it up", async () => {
    const w = await world();
    await w.tick();
    await handleInboundSms(signedSms("sms", { To: BUSINESS, From: CUSTOMER, Body: "who is this?", MessageSid: messageSid(2) }), w.send);
    expect(await sendText(w.tenant, { to: CUSTOMER, body: "Kent Plumbing", kind: "reply" }, w.send)).toEqual({ ok: false, reason: "no_consent" });
  });

  it("asks nothing after a STOP, of a number that already texted, or at night", async () => {
    const stopped = await world();
    await stopped.sms.appendConsent(SLUG, { phone: CUSTOMER, event: "opt_out", source: "keyword_stop", evidence: "STOP", at: DAYTIME });
    expect(await stopped.tick()).toBe("opted_out");
    const known = await world();
    await known.sms.recordMessage(SLUG, { direction: "inbound", kind: "inbound", counterpart: CUSTOMER, businessNumber: BUSINESS, body: "hi", segments: 1, providerSid: null, at: DAYTIME });
    expect(await known.tick()).toBe("already_known");
    const night = await world();
    expect(await night.tick(NIGHT)).toBe("quiet_hours");
    expect(await night.sms.consentEvents(SLUG)).toEqual([]);
    for (const w of [stopped, known, night]) expect(w.messaging.sent).toEqual([]);
  });

  it("a pending tick never outranks a STOP or an opt in", async () => {
    const w = await world();
    await w.sms.appendConsent(SLUG, { phone: CUSTOMER, event: "opt_out", source: "keyword_stop", evidence: "STOP", at: DAYTIME });
    await w.sms.appendConsent(SLUG, { phone: CUSTOMER, event: "opt_in_pending", source: "quote_form", evidence: "may text", promptVersion: "c".repeat(64), at: NIGHT });
    expect((await w.sms.latestConsent(SLUG, CUSTOMER))?.event).toBe("opt_out");
  });
});

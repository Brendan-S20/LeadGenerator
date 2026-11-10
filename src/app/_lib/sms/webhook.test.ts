import { describe, expect, it } from "vitest";
import { handleTwilioWebhook } from "@/app/_lib/call-tracking/webhook";
import { callSid } from "@/app/_lib/call-tracking/testing";
import { twilioSignature } from "@/lib/providers/telephony";
import { CONTACT_INBOX } from "@/app/control/_components/launch-flags";
import { SMS_HELP_EMAIL } from "./copy";
import { BUSINESS, CUSTOMER, ENV, MAIN_SID, MAIN_TOKEN, messageSid, ORIGIN, OTHER, signedSms, smsWorld, SUB_SID, SUB_TOKEN } from "./testing";
import { handleInboundSms, handleTextBackKeypress, onDialEnded } from "./webhook";

const inbound = (body: string, n = 1, from = CUSTOMER) => signedSms("sms", { MessageSid: messageSid(n), From: from, To: BUSINESS, Body: body, NumSegments: "1" });

describe("texting webhooks: refusals before anything is read", () => {
  it("answer 404 while the flag is off, before the signature or the store", async () => {
    const w = await smsWorld();
    const deps = { ...w.deps, live: false, sms: new Proxy(w.sms, { get: () => { throw new Error("store read"); } }) };
    expect((await handleInboundSms(inbound("hi"), deps)).status).toBe(404);
    expect((await handleTextBackKeypress(signedSms("textback", { Digits: "1", From: CUSTOMER, To: BUSINESS }), deps)).status).toBe(404);
  });

  it("reject an unsigned request with 403 and record nothing", async () => {
    const w = await smsWorld();
    const req = { ...inbound("hello"), signature: null };
    expect(await handleInboundSms(req, w.deps)).toEqual({ status: 403, body: "Forbidden", xml: false });
    expect((await handleTextBackKeypress({ ...signedSms("textback", { Digits: "1", From: CUSTOMER, To: BUSINESS }), signature: null }, w.deps)).status).toBe(403);
    expect(w.sms.messageRows).toHaveLength(0);
    expect(w.sms.consentRows).toHaveLength(0);
  });

  it("reject a forged, malformed or tampered signature with 403", async () => {
    const w = await smsWorld();
    expect((await handleInboundSms({ ...inbound("hi"), signature: "not-base64" }, w.deps)).status).toBe(403);
    expect((await handleInboundSms(signedSms("sms", { MessageSid: messageSid(1), From: CUSTOMER, To: BUSINESS, Body: "hi" }, { token: "wrong-token-0123456789abc" }), w.deps)).status).toBe(403);
    const good = inbound("hi");
    const tampered = { ...good, params: good.params.map(([k, v]) => (k === "Body" ? ([k, "STOP"] as [string, string]) : ([k, v] as [string, string]))) };
    expect((await handleInboundSms(tampered, w.deps)).status).toBe(403);
    expect(w.sms.messageRows).toHaveLength(0);
  });

  it("refuse a subaccount delivery when no subaccount token can be looked up (fail closed)", async () => {
    const w = await smsWorld();
    const { subaccountToken: _drop, ...noLookup } = w.deps;
    void _drop;
    expect((await handleInboundSms(inbound("hi"), noLookup)).status).toBe(403);
  });

  it("refuse with 403 when no webhook origin is configured", async () => {
    const w = await smsWorld();
    expect((await handleInboundSms(inbound("hi"), { ...w.deps, origin: null })).status).toBe(403);
  });

  it("ignore a delivery signed by the main account for a number in a subaccount", async () => {
    const w = await smsWorld();
    const pairs: Array<[string, string]> = [
      ["AccountSid", MAIN_SID],
      ["MessageSid", messageSid(1)],
      ["From", CUSTOMER],
      ["To", BUSINESS],
      ["Body", "hi"],
    ];
    const req = { search: "", params: pairs, signature: twilioSignature(MAIN_TOKEN, `${ORIGIN}/api/telephony/twilio/sms`, pairs) };
    const out = await handleInboundSms(req, w.deps);
    expect(out.status).toBe(200);
    expect(w.sms.messageRows).toHaveLength(0);
  });
});

describe("inbound texts and keywords", () => {
  it("an inbound text shows in the owner's inbox and alerts the owner, with no reply", async () => {
    const w = await smsWorld();
    const out = await handleInboundSms(inbound("Can you come Thursday?"), w.deps);
    expect(out).toMatchObject({ status: 200, xml: true });
    expect(out.body).not.toContain("<Message>");
    const msgs = await w.sms.messages("kent-plumbing");
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({ direction: "inbound", kind: "inbound", counterpart: CUSTOMER, body: "Can you come Thursday?" });
    expect(w.notifier.notices).toEqual([{ kind: "owner_inbound", slug: "kent-plumbing", at: expect.any(String) }]);
  });

  it("a retried webhook does not log the text twice", async () => {
    const w = await smsWorld();
    await handleInboundSms(inbound("hello"), w.deps);
    await handleInboundSms(inbound("hello"), w.deps);
    expect(w.sms.messageRows.filter((m) => m.direction === "inbound")).toHaveLength(1);
  });

  it("STOP records an opt-out and answers once; START opts back in", async () => {
    const w = await smsWorld();
    const stop = await handleInboundSms(inbound(" stop ", 1), w.deps);
    expect(stop.body).toContain("<Message>You will get no more texts from Kent Plumbing");
    expect(await w.sms.latestConsent("kent-plumbing", CUSTOMER)).toMatchObject({ event: "opt_out", source: "keyword_stop" });
    w.setNow(new Date(w.deps.now!().getTime() + 1000));
    const start = await handleInboundSms(inbound("START", 2), w.deps);
    expect(start.body).toContain("You can get texts from Kent Plumbing again");
    expect(await w.sms.latestConsent("kent-plumbing", CUSTOMER)).toMatchObject({ event: "opt_in", source: "keyword_start" });
    // Append only: both events are kept.
    expect(w.sms.consentRows.map((r) => r.event)).toEqual(["opt_out", "opt_in"]);
  });

  it("every STOP synonym opts out; a sentence with stop in it does not", async () => {
    for (const word of ["STOPALL", "unsubscribe", "Cancel", "END", "quit", "STOP."]) {
      const w = await smsWorld();
      await handleInboundSms(inbound(word), w.deps);
      expect((await w.sms.latestConsent("kent-plumbing", CUSTOMER))?.event).toBe("opt_out");
    }
    const w = await smsWorld();
    await handleInboundSms(inbound("Please stop by at 3"), w.deps);
    expect(await w.sms.latestConsent("kent-plumbing", CUSTOMER)).toBeNull();
  });

  it("HELP answers with the support inbox (CONTACT_INBOX) and no phone number", async () => {
    const w = await smsWorld();
    const out = await handleInboundSms(inbound("help"), w.deps);
    // The address is spelled only as the inbox constant (control/page.test.ts, issue #26).
    expect(SMS_HELP_EMAIL).toBe(CONTACT_INBOX);
    expect(CONTACT_INBOX).toBe(["support", "customerready.app"].join("@"));
    expect(out.body).toContain(CONTACT_INBOX);
    expect(out.body).not.toMatch(/\(?\d{3}\)?[ .-]?\d{3}[ .-]?\d{4}|\+1\d{10}/);
    expect(out.body).toContain("Reply STOP to opt out");
  });

  it("HELP is answered for someone who opted out", async () => {
    const w = await smsWorld();
    await handleInboundSms(inbound("STOP", 1), w.deps);
    const out = await handleInboundSms(inbound("HELP", 2), w.deps);
    expect(out.body).toContain(SMS_HELP_EMAIL);
  });

  it("before the campaign is approved, STOP is still recorded and nothing is answered", async () => {
    const w = await smsWorld({ approved: false });
    const out = await handleInboundSms(inbound("STOP"), w.deps);
    expect(out.body).not.toContain("<Message>");
    expect((await w.sms.latestConsent("kent-plumbing", CUSTOMER))?.event).toBe("opt_out");
  });

  it("STOP is recorded even when the tenant's plan has lapsed or the tenant cannot be read (compliance fix B)", async () => {
    const w = await smsWorld();
    const lapsed = { ...w.tenant, subscription: { ...w.tenant.subscription, state: "canceled" as const } };
    await handleInboundSms(inbound("STOP", 1), { ...w.deps, tenant: async () => lapsed });
    expect((await w.sms.latestConsent("kent-plumbing", CUSTOMER))?.event).toBe("opt_out");
    await handleInboundSms(inbound("STOP", 2, OTHER), { ...w.deps, tenant: async () => null });
    expect((await w.sms.latestConsent("kent-plumbing", OTHER))?.event).toBe("opt_out");
  });

  it("STOP is recorded before the message write, so a failing message write does not lose it (compliance fix B)", async () => {
    const w = await smsWorld();
    const broken = { ...w.sms, recordMessage: async () => { throw new Error("down"); } };
    await handleInboundSms(inbound("STOP"), { ...w.deps, sms: broken });
    expect((await w.sms.latestConsent("kent-plumbing", CUSTOMER))?.event).toBe("opt_out");
  });

  it("a text to a number we do not serve is ignored", async () => {
    const w = await smsWorld();
    const out = await handleInboundSms(signedSms("sms", { MessageSid: messageSid(9), From: CUSTOMER, To: "+16165550999", Body: "hi" }), w.deps);
    expect(out.status).toBe(200);
    expect(w.sms.messageRows).toHaveLength(0);
  });
});

describe("missed-call text-back", () => {
  async function missedCall(w: Awaited<ReturnType<typeof smsWorld>>, n = 1) {
    const sid = callSid(n);
    await w.calls.recordCallStart(w.number, { providerCallSid: sid, caller: CUSTOMER, at: w.deps.now!() });
    const row = (await w.calls.applyCallEvent(sid, { dialStatus: "no-answer", durationSeconds: 0 }))!;
    return { sid, row };
  }

  it("a missed call through the #11 dial webhook is offered a text, by keypress", async () => {
    const w = await smsWorld();
    const sid = callSid(1);
    await w.calls.recordCallStart(w.number, { providerCallSid: sid, caller: CUSTOMER, at: w.deps.now!() });
    const pairs: Array<[string, string]> = [
      ["AccountSid", SUB_SID],
      ["CallSid", sid],
      ["To", BUSINESS],
      ["DialCallStatus", "no-answer"],
      ["DialCallDuration", "0"],
    ];
    const signature = twilioSignature(SUB_TOKEN, `${ORIGIN}/api/telephony/twilio/dial`, pairs);
    const answer = await handleTwilioWebhook(
      "dial",
      { search: "", params: pairs, signature },
      {
        live: true,
        origin: ORIGIN,
        env: ENV,
        subaccountToken: w.deps.subaccountToken,
        store: () => w.calls,
        onDialEnded: (call, number) => onDialEnded(call, number, w.deps),
      },
    );
    expect(answer.body).toContain("<Gather");
    expect(answer.body).toContain("press 1");
    expect(answer.body).toContain(`${ORIGIN}/api/telephony/twilio/textback`);
    expect(w.messaging.sent).toHaveLength(0);
  });

  it("an answered call is not offered a text", async () => {
    const w = await smsWorld();
    const sid = callSid(2);
    await w.calls.recordCallStart(w.number, { providerCallSid: sid, caller: CUSTOMER, at: w.deps.now!() });
    const row = (await w.calls.applyCallEvent(sid, { dialStatus: "completed", durationSeconds: 90 }))!;
    expect(await onDialEnded(row, w.number, w.deps)).toBeNull();
  });

  it("pressing 1 records consent and sends exactly one text from the business number within the same request", async () => {
    const w = await smsWorld();
    const { row } = await missedCall(w);
    expect(await onDialEnded(row, w.number, w.deps)).toContain("<Gather");
    const out = await handleTextBackKeypress(signedSms("textback", { Digits: "1", From: CUSTOMER, To: BUSINESS, CallSid: callSid(1) }), w.deps);
    expect(out.body).toContain("sending you a text");
    expect(w.messaging.sent).toHaveLength(1);
    expect(w.messaging.sent[0]).toMatchObject({ account: SUB_SID, from: BUSINESS, to: CUSTOMER });
    expect(w.messaging.sent[0]!.body).toContain("Reply STOP to opt out");
    expect(await w.sms.latestConsent("kent-plumbing", CUSTOMER)).toMatchObject({ event: "opt_in", source: "call_keypress" });
    const sent = (await w.sms.messages("kent-plumbing")).filter((m) => m.kind === "text_back");
    expect(sent).toHaveLength(1);
    // Sent at the keypress instant: well inside a minute of the missed call.
    expect(new Date(sent[0]!.at).getTime() - new Date(row.startedAt).getTime()).toBeLessThan(60_000);
  });

  it("no more than one text-back per caller in 24 hours", async () => {
    const w = await smsWorld();
    await missedCall(w, 1);
    await handleTextBackKeypress(signedSms("textback", { Digits: "1", From: CUSTOMER, To: BUSINESS }), w.deps);
    w.setNow(new Date(w.deps.now!().getTime() + 60 * 60 * 1000));
    const { row } = await missedCall(w, 2);
    expect(await onDialEnded(row, w.number, w.deps)).toBeNull();
    await handleTextBackKeypress(signedSms("textback", { Digits: "1", From: CUSTOMER, To: BUSINESS }), w.deps);
    expect(w.messaging.sent).toHaveLength(1);
    w.setNow(new Date(w.deps.now!().getTime() + 24 * 60 * 60 * 1000));
    const third = await missedCall(w, 3);
    expect(await onDialEnded(third.row, w.number, w.deps)).toContain("<Gather");
  });

  it("STOP blocks every later text, including a text-back, and a keypress does not undo it", async () => {
    const w = await smsWorld();
    await handleInboundSms(inbound("STOP"), w.deps);
    const { row } = await missedCall(w);
    expect(await onDialEnded(row, w.number, w.deps)).toBeNull();
    const out = await handleTextBackKeypress(signedSms("textback", { Digits: "1", From: CUSTOMER, To: BUSINESS }), w.deps);
    expect(out.body).toContain("opted out");
    expect(w.messaging.sent).toHaveLength(0);
    expect((await w.sms.latestConsent("kent-plumbing", CUSTOMER))?.event).toBe("opt_out");
  });

  it("no offer when the owner has not approved a text-back, or registration is not approved, or the flag is off", async () => {
    for (const w of [await smsWorld({ template: null }), await smsWorld({ approved: false })]) {
      const { row } = await missedCall(w);
      expect(await onDialEnded(row, w.number, w.deps)).toBeNull();
    }
    const w = await smsWorld();
    const { row } = await missedCall(w);
    expect(await onDialEnded(row, w.number, { ...w.deps, live: false })).toBeNull();
  });

  it("a key other than 1 sends nothing", async () => {
    const w = await smsWorld();
    await handleTextBackKeypress(signedSms("textback", { Digits: "2", From: CUSTOMER, To: BUSINESS }), w.deps);
    expect(w.messaging.sent).toHaveLength(0);
    expect(w.sms.consentRows).toHaveLength(0);
  });
});

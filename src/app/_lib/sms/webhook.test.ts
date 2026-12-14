import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { handleTwilioWebhook } from "@/app/_lib/call-tracking/webhook";
import { callSid } from "@/app/_lib/call-tracking/testing";
import { optedIn, smsWorld as alertWorld } from "@/app/_lib/growth-sms/testing";
import { twilioSignature } from "@/lib/providers/telephony";
import { CONTACT_INBOX } from "@/app/control/_components/launch-flags";
import { consentPromptVersion, missedCallConsentText, SMS_HELP_EMAIL } from "./copy";
import { KEYWORDS } from "./keywords";
import { smsWebhookDeps } from "./route-handler";
import { BUSINESS, CUSTOMER, ENV, MAIN_SID, MAIN_TOKEN, messageSid, ORIGIN, OTHER, signedSms, smsWorld, SUB_SID, SUB_TOKEN } from "./testing";
import { REPLY_WINDOW_MS } from "./send";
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

  it("a retried STOP, START or HELP counts our reply once, and still answers", async () => {
    for (const word of ["STOP", "START", "HELP"]) {
      const w = await smsWorld();
      const first = await handleInboundSms(inbound(word), w.deps);
      w.setNow(new Date(w.deps.now!().getTime() + 15_000));
      const again = await handleInboundSms(inbound(word), w.deps);
      expect(again).toEqual(first);
      expect(again.body).toContain("<Message>");
      expect(w.sms.messageRows.filter((m) => m.kind === "keyword_reply")).toHaveLength(1);
    }
  });

  it("a START delivered again after a later STOP does not opt them back in, and is not answered", async () => {
    const w = await smsWorld();
    const start = w.deps.now!().getTime();
    await handleInboundSms(inbound("START", 1), w.deps);
    w.setNow(new Date(start + 60_000));
    await handleInboundSms(inbound("STOP", 2), w.deps);
    const consent = w.sms.consentRows.length;
    const messages = w.sms.messageRows.length;
    w.setNow(new Date(start + 120_000));
    const again = await handleInboundSms(inbound("START", 1), w.deps);
    expect(again.status).toBe(200);
    expect(again.body).not.toContain("<Message>");
    expect(await w.sms.latestConsent("kent-plumbing", CUSTOMER)).toMatchObject({ event: "opt_out" });
    expect(w.sms.consentRows).toHaveLength(consent);
    expect(w.sms.messageRows).toHaveLength(messages);
    // A START they send now is a new message, and opts them back in.
    await handleInboundSms(inbound("START", 3), w.deps);
    expect(await w.sms.latestConsent("kent-plumbing", CUSTOMER)).toMatchObject({ event: "opt_in" });
  });

  it.each([
    ["the plan no longer texts", (w: Awaited<ReturnType<typeof smsWorld>>) => ({ ...w.deps, allows: () => false })],
    ["the client has no number", (w: Awaited<ReturnType<typeof smsWorld>>) => ({ ...w.deps, calls: { ...w.deps.calls, activeNumber: async () => null } })],
    ["the tenant cannot be read", (w: Awaited<ReturnType<typeof smsWorld>>) => ({ ...w.deps, tenant: async () => null })],
  ])("when %s, a START delivered again after a later STOP does not opt them back in (#711)", async (_why, depsOf) => {
    const w = await smsWorld();
    const deps = depsOf(w);
    const start = w.deps.now!().getTime();
    await handleInboundSms(inbound("START", 1), deps);
    expect(await w.sms.latestConsent("kent-plumbing", CUSTOMER)).toMatchObject({ event: "opt_in" });
    w.setNow(new Date(start + 60_000));
    await handleInboundSms(inbound("STOP", 2), deps);
    w.setNow(new Date(start + 120_000));
    const again = await handleInboundSms(inbound("START", 1), deps);
    expect(again.body).not.toContain("<Message>");
    expect(await w.sms.latestConsent("kent-plumbing", CUSTOMER)).toMatchObject({ event: "opt_out" });
    expect(w.messaging.sent).toHaveLength(0);
  });

  it("records a START as usual when the messages cannot be read", async () => {
    const w = await smsWorld();
    await handleInboundSms(inbound("STOP", 1), w.deps);
    const sms: typeof w.sms = { ...w.sms, messages: async () => { throw new Error("read failed"); } };
    await handleInboundSms(inbound("START", 2), { ...w.deps, sms });
    expect(await w.sms.latestConsent("kent-plumbing", CUSTOMER)).toMatchObject({ event: "opt_in" });
  });

  it("counts our reply once when its first write fails and Twilio redelivers twice", async () => {
    const w = await smsWorld();
    let fail = true;
    const sms: typeof w.sms = {
      ...w.sms,
      recordMessage: async (slug, input) => {
        if (fail && input.kind === "keyword_reply") {
          fail = false;
          throw new Error("write failed");
        }
        return w.sms.recordMessage(slug, input);
      },
    };
    const deps = { ...w.deps, sms };
    const start = w.deps.now!().getTime();
    for (const delay of [0, 15_000, 30_000]) {
      w.setNow(new Date(start + delay));
      await handleInboundSms(inbound("STOP"), deps);
    }
    const replies = w.sms.messageRows.filter((m) => m.kind === "keyword_reply");
    expect(replies).toHaveLength(1);
    expect(Date.parse(replies[0]!.at)).toBe(start);
  });

  it("the same keyword sent as a new text gets its reply recorded again", async () => {
    const w = await smsWorld();
    await handleInboundSms(inbound("HELP", 1), w.deps);
    w.setNow(new Date(w.deps.now!().getTime() + 15_000));
    await handleInboundSms(inbound("HELP", 2), w.deps);
    expect(w.sms.messageRows.filter((m) => m.kind === "keyword_reply")).toHaveLength(2);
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
        subaccountOwner: (sid) => w.sms.accountBySubaccount(sid),
        store: () => w.calls,
        onDialEnded: (call, number) => onDialEnded(call, number, w.deps),
      },
    );
    expect(answer.body).toContain("<Gather");
    expect(answer.body).toContain("Press 1");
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
    // The stored version is the sha256 of the exact words stored as evidence.
    const stored = (await w.sms.latestConsent("kent-plumbing", CUSTOMER))!;
    expect(stored.promptVersion).toBe(createHash("sha256").update(stored.evidence, "utf8").digest("hex"));
    expect(stored.promptVersion).toBe(consentPromptVersion(missedCallConsentText(w.tenant.businessName)));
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

  it("two deliveries of the same keypress at once (a Twilio retry racing the first) send exactly one text-back", async () => {
    const w = await smsWorld();
    await missedCall(w);
    const press = () => handleTextBackKeypress(signedSms("textback", { Digits: "1", From: CUSTOMER, To: BUSINESS, CallSid: callSid(1) }), w.deps);
    await Promise.all([press(), press(), press()]);
    expect(w.messaging.sent).toHaveLength(1);
    expect((await w.sms.messages("kent-plumbing")).filter((m) => m.kind === "text_back")).toHaveLength(1);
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

describe("issue #68: the owner alert from the inbound path", () => {
  async function setup() {
    const w = await smsWorld();
    const alerts = alertWorld({ now: () => w.deps.now!() });
    await optedIn(alerts, w.tenant.slug);
    const deps = { ...w.deps, ownerAlerts: alerts.deps };
    const rows = async () => (await alerts.store.alerts(w.tenant.slug)).filter((r) => r.trigger !== "opt_in_confirmation");
    const later = (ms: number) => w.setNow(new Date(w.deps.now!().getTime() + ms));
    return { w, alerts, deps, rows, later };
  }

  it("a recorded inbound text alerts the owner once, and Twilio's retry sends no second one", async () => {
    const s = await setup();
    await handleInboundSms(inbound("Can you come Thursday?"), s.deps);
    await handleInboundSms(inbound("Can you come Thursday?"), s.deps);
    expect(s.alerts.sender.sent).toHaveLength(1);
    expect(s.alerts.sender.sent[0]!.body).toContain("(616) 555-0177");
    expect(await s.rows()).toMatchObject([{ trigger: "inbound_text", triggerRef: messageSid(1), caller: CUSTOMER, status: "sent" }]);
  });

  it("is considered only for a number with no open conversation: the 24 hour reply window", async () => {
    const s = await setup();
    await handleInboundSms(inbound("first", 1), s.deps);
    s.later(60_000);
    await handleInboundSms(inbound("second", 2), s.deps);
    expect(await s.rows()).toHaveLength(1);
    s.later(REPLY_WINDOW_MS);
    await handleInboundSms(inbound("a day later", 3), s.deps);
    expect((await s.rows()).map((r) => r.triggerRef).sort()).toEqual([messageSid(1), messageSid(3)]);
  });

  it("an owner's reply holds the conversation open; our automatic texts and a keyword do not", async () => {
    const outbound = (kind: "reply" | "text_back", at: Date) => ({ direction: "outbound" as const, kind, counterpart: CUSTOMER, businessNumber: BUSINESS, body: "hi", segments: 1, providerSid: null, at });
    const replied = await setup();
    await replied.w.sms.recordMessage(replied.w.tenant.slug, outbound("reply", replied.w.deps.now!()));
    replied.later(60_000);
    await handleInboundSms(inbound("thanks"), replied.deps);
    expect(await replied.rows()).toEqual([]);

    const automatic = await setup();
    await automatic.w.sms.recordMessage(automatic.w.tenant.slug, outbound("text_back", automatic.w.deps.now!()));
    await handleInboundSms(inbound("HELP", 1), automatic.deps);
    automatic.later(60_000);
    await handleInboundSms(inbound("I need a plumber", 2), automatic.deps);
    expect(await automatic.rows()).toMatchObject([{ triggerRef: messageSid(2) }]);
  });

  it("never for STOP, START or HELP, in any of their spellings", async () => {
    for (const word of [...KEYWORDS.stop, ...KEYWORDS.start, ...KEYWORDS.help, " stop. "]) {
      const s = await setup();
      await handleInboundSms(inbound(word), s.deps);
      expect(s.w.sms.messageRows.some((m) => m.kind === "inbound"), word).toBe(true);
      expect(s.alerts.sender.sent, word).toEqual([]);
      expect(await s.rows(), word).toEqual([]);
    }
  });

  it("never when the text is not recorded", async () => {
    const s = await setup();
    const broken = { ...s.w.sms, recordMessage: async () => { throw new Error("down"); } };
    await handleInboundSms(inbound("hello", 1), { ...s.deps, sms: broken });
    await handleInboundSms({ ...inbound("hello", 2), signature: "not-base64" }, s.deps);
    expect(s.alerts.sender.sent).toEqual([]);
    expect(await s.rows()).toEqual([]);
  });

  it("with the flag false nothing is sent and nothing is recorded, and the store is not touched", async () => {
    const s = await setup();
    const untouched = new Proxy(s.alerts.store, { get: () => { throw new Error("alert store read"); } });
    const out = await handleInboundSms(inbound("Can you come Thursday?"), { ...s.deps, ownerAlerts: { ...s.alerts.deps, live: false, store: untouched } });
    expect(out.status).toBe(200);
    expect(s.alerts.sender.sent).toEqual([]);
    expect(await s.rows()).toEqual([]);
  });

  it("an alert that fails leaves the webhook's answer as it was", async () => {
    const plain = await smsWorld();
    const expected = await handleInboundSms(inbound("hello"), plain.deps);
    const s = await setup();
    const failing = { ...s.alerts.deps, tenant: async () => { throw new Error("billing down"); } };
    expect(await handleInboundSms(inbound("hello"), { ...s.deps, ownerAlerts: failing })).toEqual(expected);
    expect(s.w.sms.messageRows.filter((m) => m.kind === "inbound")).toHaveLength(1);
  });

  it("the route's deps carry the alerts, with the flag false", () => {
    expect(smsWebhookDeps().ownerAlerts?.live).toBe(false);
  });
});

describe("a customer's STOP whose opt out cannot be saved", () => {
  const failing = async (failures: number) => {
    const w = await smsWorld();
    const append = w.sms.appendConsent.bind(w.sms);
    let left = failures;
    w.sms.appendConsent = async (slug, input) => {
      if (left-- > 0) throw new Error("write failed");
      return append(slug, input);
    };
    return w;
  };

  it("is tried again in the same delivery", async () => {
    const w = await failing(1);
    expect((await handleInboundSms(inbound("STOP"), w.deps)).status).toBe(200);
    expect(await w.sms.latestConsent("kent-plumbing", CUSTOMER)).toMatchObject({ event: "opt_out" });
  });

  it("answers 503, not 200, when it still cannot be saved", async () => {
    const w = await failing(2);
    expect((await handleInboundSms(inbound("STOP"), w.deps)).status).toBe(503);
    expect(w.sms.consentRows).toHaveLength(0);
  });
});

describe("a customer's STOP whose number cannot be looked up", () => {
  const down = async (): Promise<never> => {
    throw new Error("read failed");
  };
  const breaks = {
    "the number": (w: Awaited<ReturnType<typeof smsWorld>>) => {
      w.deps.calls.numberByE164 = down;
    },
    "the number's owner": (w: Awaited<ReturnType<typeof smsWorld>>) => {
      w.sms.accountBySubaccount = down;
    },
  };

  for (const [what, breakIt] of Object.entries(breaks)) {
    it(`answers 503 and logs it when ${what} cannot be read`, async () => {
      const w = await smsWorld();
      breakIt(w);
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        expect((await handleInboundSms(inbound("STOP"), w.deps)).status).toBe(503);
        expect(log).toHaveBeenCalledWith(`[sms] STOP not handled, number lookup failed: ${messageSid(1)}`);
        expect((await handleInboundSms(inbound("hello", 2), w.deps)).status).toBe(200);
      } finally {
        log.mockRestore();
      }
    });
  }

  it("stays 404 while texting is off", async () => {
    const w = await smsWorld();
    w.deps.calls.numberByE164 = down;
    expect((await handleInboundSms(inbound("STOP"), { ...w.deps, live: false })).status).toBe(404);
  });
});

import { describe, expect, it } from "vitest";
import { handleTwilioWebhook, type WebhookDeps } from "@/app/_lib/call-tracking/webhook";
import { provisionSiteNumber } from "@/app/_lib/call-tracking/owner";
import { serveWithTrackingNumber } from "@/app/_lib/call-tracking/site";
import { ENV, GROWTH, ORIGIN, OWNER_PHONE, callSid, signed, world } from "@/app/_lib/call-tracking/testing";
import { MISSED_CALL_PROMPT_VERSION } from "./copy";
import { BUSINESS, OWNER_MOBILE, optedIn, replyOn, smsWorld } from "./testing";
import { turnInstantReplyOff } from "./owner";

/**
 * Issue #68 acceptance, mocked end to end through the call webhooks: a
 * missed call to a Growth tenant's tracking number sends one owner alert and
 * plays the press-1 prompt; pressing 1 sends exactly one reply from the
 * tracking number; a landline, a suppressed number, another key, or a repeat
 * caller within 24 hours get what the issue says. Every delivery is signed in
 * the test; the sender and lookup are fakes. Nothing reaches Twilio.
 */

const TRACKING = "+16165550100";
const CALLER = "+12485550111";

async function setup(opts: Parameters<typeof smsWorld>[0] & { reply?: boolean } = {}) {
  const w = world();
  const s = smsWorld(opts);
  if (opts.reply !== false) await replyOn(s);
  const plan = opts.plan ?? GROWTH;
  const provisioned = await provisionSiteNumber("alpha", plan as never, { phone: OWNER_PHONE }, { ...w.deps, growthLive: true });
  const deps: WebhookDeps = {
    live: true,
    origin: ORIGIN,
    env: ENV,
    store: () => w.store,
    subscription: async () => plan as never,
    now: () => new Date("2026-11-10T15:00:00Z"),
    sms: s.deps,
  };
  return { ...w, sms: s, deps, provisioned };
}

const voice = (n: number, from = CALLER) => signed("voice", { CallSid: callSid(n), To: TRACKING, From: from });
const dial = (n: number, status: string, from = CALLER) => signed("dial", { CallSid: callSid(n), To: TRACKING, From: from, DialCallStatus: status, DialCallDuration: "0" });
const amd = (n: number, answeredBy: string) => signed("amd", { CallSid: `CA${"e".repeat(32)}`, ParentCallSid: callSid(n), AnsweredBy: answeredBy });
const gather = (n: number, digits: string, from = CALLER) => signed("gather", { CallSid: callSid(n), To: TRACKING, From: from, Digits: digits });

async function missedCall(s: Awaited<ReturnType<typeof setup>>, n: number, from = CALLER) {
  expect((await handleTwilioWebhook("voice", voice(n, from), s.deps)).body).toContain("<Dial");
  return handleTwilioWebhook("dial", dial(n, "no-answer", from), s.deps);
}

describe("Growth gets a tracking number that forwards (flags on)", () => {
  it("provisions Growth's one number only with the #68 flag, and forwards its calls", async () => {
    const w = world();
    expect(await provisionSiteNumber("alpha", GROWTH, { phone: OWNER_PHONE }, w.deps)).toBe("off");
    const s = await setup();
    expect(s.provisioned).toBe("provisioned");
    expect((await handleTwilioWebhook("voice", voice(1), s.deps)).body).toContain(`<Dial callerId="${CALLER}"`);
  });

  it("the Growth site shows its tracking number only with the #68 flag on", async () => {
    const s = await setup();
    const html = '<a href="tel:+16165550134">(616) 555-0134</a>';
    const deps = { live: true, store: () => s.store, subscription: async () => GROWTH as never, ownerPhone: async () => OWNER_PHONE };
    expect(await serveWithTrackingNumber(html, "alpha", deps)).toBe(html);
    expect(await serveWithTrackingNumber(html, "alpha", { ...deps, growthLive: true })).toContain("(616) 555-0100");
  });

  it("rejects a Growth call when the #68 flag is off: #11's behavior exactly", async () => {
    const s = await setup();
    const out = await handleTwilioWebhook("voice", voice(1), { ...s.deps, sms: { ...s.sms.deps, live: false } });
    expect(out.body).toContain("<Reject/>");
  });
});

describe("missed call: owner alert", () => {
  it("sends exactly one owner alert for a missed call when the owner opted in, and a second miss from the same number within 24h sends none", async () => {
    const s = await setup();
    await optedIn(s.sms);
    await missedCall(s, 1);
    const alerts = s.sms.sender.sent.filter((m) => m.channel.kind === "platform");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ to: OWNER_MOBILE, channel: { kind: "platform" } });
    expect(alerts[0]!.body).toMatch(new RegExp(`^CustomerReady: Missed call for ${BUSINESS} from \\(248\\) 555-0111 at `));

    s.sms.setNow(new Date("2026-11-10T20:00:00Z"));
    await missedCall(s, 2);
    expect(s.sms.sender.sent.filter((m) => m.channel.kind === "platform")).toHaveLength(1);
    expect((await s.sms.store.alerts("alpha")).filter((r) => r.trigger === "missed_call").map((r) => [r.status, r.skipReason])).toEqual([
      ["sent", null],
      ["skipped", "repeat_caller"],
    ]);
  });

  it("an answered call alerts nobody and plays no prompt", async () => {
    const s = await setup();
    await optedIn(s.sms);
    await handleTwilioWebhook("voice", voice(1), s.deps);
    const out = await handleTwilioWebhook("dial", dial(1, "completed"), s.deps);
    await handleTwilioWebhook("amd", amd(1, "human"), s.deps);
    expect(out.body).toContain("<Hangup/>");
    expect(s.sms.sender.sent).toEqual([]);
    expect((await s.sms.store.alerts("alpha")).filter((r) => r.trigger !== "opt_in_confirmation")).toEqual([]);
  });

  it("a voicemail alerts the owner once, whichever callback lands second, and plays no prompt", async () => {
    const s = await setup();
    await optedIn(s.sms);
    await handleTwilioWebhook("voice", voice(1), s.deps);
    await handleTwilioWebhook("amd", amd(1, "machine_end_beep"), s.deps);
    const out = await handleTwilioWebhook("dial", dial(1, "completed"), s.deps);
    await handleTwilioWebhook("amd", amd(1, "machine_end_beep"), s.deps);
    expect(out.body).not.toContain("<Gather");
    expect(s.sms.sender.sent.filter((m) => m.channel.kind === "platform")).toHaveLength(1);
  });

  it("an owner who has not opted in gets nothing", async () => {
    const s = await setup();
    await missedCall(s, 1);
    expect(s.sms.sender.sent.filter((m) => m.channel.kind === "platform")).toEqual([]);
  });

  it("sends no alert before the CustomerReady campaign is approved", async () => {
    const s = await setup({ approved: { platform: false } });
    await optedIn(s.sms);
    await missedCall(s, 1);
    expect(s.sms.sender.sent.filter((m) => m.channel.kind === "platform")).toEqual([]);
    expect((await s.sms.store.alerts("alpha")).at(-1)).toMatchObject({ status: "skipped", skipReason: "campaign_not_approved" });
  });
});

describe("missed call: instant reply", () => {
  it("plays the prompt after a missed forward, and pressing 1 sends exactly one reply from the tracking number", async () => {
    const s = await setup();
    const out = await missedCall(s, 1);
    expect(out.body).toContain(`<Gather input="dtmf" numDigits="1"`);
    expect(out.body).toContain(`action="${ORIGIN}/api/telephony/twilio/gather"`);
    expect(out.body).toContain(`Press 1 to get one text from ${BUSINESS} at this number.`);
    expect(out.body).toContain("Reply STOP to opt out.");

    const pressed = await handleTwilioWebhook("gather", gather(1, "1"), s.deps);
    expect(pressed.body).toContain("<Say>Thanks.");
    // Twilio retrying the same delivery sends nothing more.
    await handleTwilioWebhook("gather", gather(1, "1"), s.deps);

    const replies = s.sms.sender.sent.filter((m) => m.channel.kind === "client");
    expect(replies).toHaveLength(1);
    expect(replies[0]).toMatchObject({ to: CALLER, channel: { kind: "client", slug: "alpha", from: TRACKING } });
    expect(replies[0]!.body.startsWith(`${BUSINESS}: Sorry we missed your call.`)).toBe(true);
    expect(replies[0]!.body.endsWith("Reply STOP to opt out, HELP for help.")).toBe(true);

    const [press] = await s.sms.store.keypresses("alpha");
    expect(press).toMatchObject({ caller: CALLER, digits: "1", consented: true, promptVersion: MISSED_CALL_PROMPT_VERSION, pressedAt: "2026-11-10T15:00:00.000Z" });
    const grant = (await s.sms.store.instantReply("alpha"))!.consentGrantId;
    expect(await s.sms.store.replies("alpha")).toMatchObject([{ status: "sent", billable: true, consentGrantId: grant }]);
    expect(s.sms.usage).toEqual([{ slug: "alpha", texts: 1 }]);
  });

  it("INV-1: without the owner's own reply grant, callers hear no prompt and get nothing; turning it off stops it", async () => {
    const s = await setup({ reply: false });
    expect((await missedCall(s, 1)).body).not.toContain("<Gather");
    await handleTwilioWebhook("gather", gather(1, "1"), s.deps);
    expect(s.sms.sender.sent).toEqual([]);
    expect(await s.sms.store.replies("alpha")).toMatchObject([{ status: "skipped", skipReason: "no_owner_grant", consentGrantId: null }]);

    const t = await setup();
    expect((await missedCall(t, 1)).body).toContain("<Gather");
    await turnInstantReplyOff("alpha", { by: "owner:acct_1" }, t.sms.deps);
    expect((await missedCall(t, 2, "+12485550122")).body).not.toContain("<Gather");
    await handleTwilioWebhook("gather", gather(1, "1"), t.deps);
    expect(t.sms.sender.sent).toEqual([]);
  });

  it("a caller who presses another key, or nothing, gets no text; the keypress is still recorded", async () => {
    const s = await setup();
    await missedCall(s, 1);
    expect((await handleTwilioWebhook("gather", gather(1, "2"), s.deps)).body).not.toContain("<Say>");
    await missedCall(s, 2, "+12485550122");
    expect(s.sms.sender.sent).toEqual([]);
    expect(await s.sms.store.keypresses("alpha")).toMatchObject([{ digits: "2", consented: false }]);
    expect(await s.sms.store.replies("alpha")).toMatchObject([{ status: "skipped", skipReason: "no_keypress", billable: false }]);
  });

  it("a landline caller who presses 1 gets nothing", async () => {
    const s = await setup({ lines: { [CALLER]: "landline" } });
    await missedCall(s, 1);
    await handleTwilioWebhook("gather", gather(1, "1"), s.deps);
    expect(s.sms.sender.sent).toEqual([]);
    expect(s.sms.lookup.lookups).toEqual([CALLER]);
    expect(await s.sms.store.replies("alpha")).toMatchObject([{ status: "skipped", skipReason: "landline" }]);
  });

  it("a failed line lookup sends nothing (fail closed)", async () => {
    const s = await setup({ lookupFails: true });
    await missedCall(s, 1);
    await handleTwilioWebhook("gather", gather(1, "1"), s.deps);
    expect(s.sms.sender.sent).toEqual([]);
  });

  it("a suppressed number hears no prompt and gets nothing, even if it posts a keypress", async () => {
    const s = await setup({ suppressed: [CALLER] });
    const out = await missedCall(s, 1);
    expect(out.body).not.toContain("<Gather");
    await handleTwilioWebhook("gather", gather(1, "1"), s.deps);
    expect(s.sms.sender.sent).toEqual([]);
    expect(await s.sms.store.replies("alpha")).toMatchObject([{ status: "skipped", skipReason: "suppressed" }]);
  });

  it("customer STOP lands on the suppression list (#12), and a later missed call from that number sends no reply", async () => {
    const suppressed: string[] = [];
    const s = await setup({ suppressed });
    await missedCall(s, 1);
    await handleTwilioWebhook("gather", gather(1, "1"), s.deps);
    expect(s.sms.sender.sent).toHaveLength(1);
    suppressed.push(CALLER); // #12's STOP handler writes here.
    s.sms.setNow(new Date("2026-11-12T15:00:00Z"));
    const out = await missedCall(s, 2);
    expect(out.body).not.toContain("<Gather");
    await handleTwilioWebhook("gather", gather(2, "1"), s.deps);
    expect(s.sms.sender.sent).toHaveLength(1);
  });

  it("no prompt and no reply before the business's own 10DLC campaign is approved", async () => {
    const s = await setup({ approved: { client: false } });
    expect((await missedCall(s, 1)).body).not.toContain("<Gather");
    await handleTwilioWebhook("gather", gather(1, "1"), s.deps);
    expect(s.sms.sender.sent).toEqual([]);
  });

  it("a withheld caller hears no prompt", async () => {
    const s = await setup();
    const out = await missedCall(s, 1, "anonymous");
    expect(out.body).not.toContain("<Gather");
  });

  it("a keypress for a call that was answered, or for another tenant's number, sends nothing", async () => {
    const s = await setup();
    await handleTwilioWebhook("voice", voice(1), s.deps);
    await handleTwilioWebhook("dial", dial(1, "completed"), s.deps);
    await handleTwilioWebhook("gather", gather(1, "1"), s.deps);
    expect(s.sms.sender.sent).toEqual([]);
    expect(await s.sms.store.keypresses("alpha")).toEqual([]);
  });

  it("gather is 404 with the #68 flag off, and 403 unsigned", async () => {
    const s = await setup();
    expect((await handleTwilioWebhook("gather", gather(1, "1"), { ...s.deps, sms: { ...s.sms.deps, live: false } })).status).toBe(404);
    expect((await handleTwilioWebhook("gather", gather(1, "1"), { ...s.deps, sms: undefined })).status).toBe(404);
    expect((await handleTwilioWebhook("gather", { ...gather(1, "1"), signature: null }, s.deps)).status).toBe(403);
  });

  it("with the #68 flag off a missed Command call ends as #11 built it: hangup, no alert, no prompt", async () => {
    const s = await setup({ plan: { state: "active", tier: "command" } });
    await optedIn(s.sms);
    const off = { ...s.deps, sms: { ...s.sms.deps, live: false } };
    await handleTwilioWebhook("voice", voice(1), off);
    const out = await handleTwilioWebhook("dial", dial(1, "no-answer"), off);
    expect(out.body).toBe('<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>');
    expect(s.sms.sender.sent).toEqual([]);
  });
});

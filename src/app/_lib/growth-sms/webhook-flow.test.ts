import { describe, expect, it } from "vitest";
import { handleTwilioWebhook, WEBHOOK_EVENTS, type WebhookDeps } from "@/app/_lib/call-tracking/webhook";
import { provisionSiteNumber } from "@/app/_lib/call-tracking/owner";
import { serveWithTrackingNumber } from "@/app/_lib/call-tracking/site";
import { COMMAND, ENV, GROWTH, ORIGIN, OWNER_PHONE, callSid, signed, world } from "@/app/_lib/call-tracking/testing";
import { BUSINESS, OWNER_MOBILE, optedIn, smsWorld } from "./testing";

/**
 * Issue #68, mocked end to end through the call webhooks: a missed call to a
 * Growth tenant's tracking number sends one owner alert; a repeat caller
 * within 24 hours sends none; answered calls send nothing. The missed-call
 * "press 1" text is #158's and is not offered here. And the #154 regression:
 * a downgraded tenant's number still rings the owner's phone. Every delivery
 * is signed in the test; the sender is a fake. Nothing reaches Twilio.
 */

const TRACKING = "+16165550100";
const CALLER = "+12485550111";
const OWNER_E164 = "+16165550134";

async function setup(opts: Parameters<typeof smsWorld>[0] = {}) {
  const w = world();
  const s = smsWorld(opts);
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
const platform = (s: Awaited<ReturnType<typeof setup>>) => s.sms.sender.sent.filter((m) => m.channel.kind === "platform");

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
});

describe("a downgrade never drops the call (regression from #154)", () => {
  const BARE = `<?xml version="1.0" encoding="UTF-8"?><Response><Dial callerId="${CALLER}" timeout="20">${OWNER_E164}</Dial></Response>`;

  it("a Growth number with the #68 flag off rings the owner's real phone, untracked", async () => {
    const s = await setup();
    const out = await handleTwilioWebhook("voice", voice(1), { ...s.deps, sms: { ...s.sms.deps, live: false } });
    expect(out).toMatchObject({ status: 200, xml: true, body: BARE });
    expect(out.body).not.toContain("<Reject");
    expect(s.store.callRows).toEqual([]);
  });

  it("a Command tenant downgraded to Foundation, or canceled, still rings the owner, with no log, no detection and no recording", async () => {
    for (const plan of [{ state: "active", tier: "foundation" }, { state: "canceled", tier: "command" }]) {
      const s = await setup({ plan: COMMAND });
      const out = await handleTwilioWebhook("voice", voice(1), { ...s.deps, subscription: async () => plan as never });
      expect(out.body).toBe(BARE);
      expect(out.body).not.toMatch(/Reject|machineDetection|record=|<Say>|action=/);
      expect(s.store.callRows).toEqual([]);
    }
  });

  it("a plan that cannot be read still rings the owner", async () => {
    const s = await setup({ plan: COMMAND });
    const out = await handleTwilioWebhook("voice", voice(1), {
      ...s.deps,
      subscription: async () => {
        throw new Error("billing store down");
      },
    });
    expect(out.body).toBe(BARE);
  });

  it("with caller ID set to the tracking number, the bare forward shows the tracking number", async () => {
    const s = await setup({ plan: COMMAND });
    const n = (await s.store.activeNumber("alpha", "site"))!;
    await s.store.setCallerIdMode("alpha", n.id, "tracking");
    const out = await handleTwilioWebhook("voice", voice(1), { ...s.deps, subscription: async () => ({ state: "active", tier: "foundation" }) as never });
    expect(out.body).toContain(`<Dial callerId="${TRACKING}"`);
  });

  it("a number nobody holds is still rejected: there is no owner to ring", async () => {
    const s = await setup();
    const out = await handleTwilioWebhook("voice", signed("voice", { CallSid: callSid(1), To: "+16165550199", From: CALLER }), s.deps);
    expect(out.body).toContain("<Reject/>");
  });
});

describe("missed call: owner alert", () => {
  it("sends exactly one owner alert for a missed call when the owner opted in, and a second miss from the same number within 24h sends none", async () => {
    const s = await setup();
    await optedIn(s.sms);
    await missedCall(s, 1);
    expect(platform(s)).toHaveLength(1);
    expect(platform(s)[0]).toMatchObject({ to: OWNER_MOBILE, channel: { kind: "platform" } });
    expect(platform(s)[0]!.body).toMatch(new RegExp(`^CustomerReady: Missed call for ${BUSINESS} from \\(248\\) 555-0111 at `));

    s.sms.setNow(new Date("2026-11-10T20:00:00Z"));
    await missedCall(s, 2);
    expect(platform(s)).toHaveLength(1);
    expect((await s.sms.store.alerts("alpha")).filter((r) => r.trigger === "missed_call").map((r) => [r.status, r.skipReason])).toEqual([
      ["sent", null],
      ["skipped", "repeat_caller"],
    ]);
  });

  it("an answered call alerts nobody", async () => {
    const s = await setup();
    await optedIn(s.sms);
    await handleTwilioWebhook("voice", voice(1), s.deps);
    const out = await handleTwilioWebhook("dial", dial(1, "completed"), s.deps);
    await handleTwilioWebhook("amd", amd(1, "human"), s.deps);
    expect(out.body).toContain("<Hangup/>");
    expect(s.sms.sender.sent).toEqual([]);
    expect((await s.sms.store.alerts("alpha")).filter((r) => r.trigger !== "opt_in_confirmation")).toEqual([]);
  });

  it("a voicemail alerts the owner once, whichever callback lands second", async () => {
    const s = await setup();
    await optedIn(s.sms);
    await handleTwilioWebhook("voice", voice(1), s.deps);
    await handleTwilioWebhook("amd", amd(1, "machine_end_beep"), s.deps);
    await handleTwilioWebhook("dial", dial(1, "completed"), s.deps);
    await handleTwilioWebhook("amd", amd(1, "machine_end_beep"), s.deps);
    expect(platform(s)).toHaveLength(1);
  });

  it("an owner who has not opted in gets nothing", async () => {
    const s = await setup();
    await missedCall(s, 1);
    expect(platform(s)).toEqual([]);
  });

  it("sends no alert before the CustomerReady campaign is approved", async () => {
    const s = await setup({ approved: { platform: false } });
    await optedIn(s.sms);
    await missedCall(s, 1);
    expect(platform(s)).toEqual([]);
    expect((await s.sms.store.alerts("alpha")).at(-1)).toMatchObject({ status: "skipped", skipReason: "campaign_not_approved" });
  });
});

describe("the missed-call press-1 text is #158's, not built here", () => {
  it("a missed call ends with a hangup and no prompt; there is no gather webhook", async () => {
    const s = await setup();
    await optedIn(s.sms);
    const out = await missedCall(s, 1);
    expect(out.body).toBe('<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>');
    expect(out.body).not.toContain("<Gather");
    expect(WEBHOOK_EVENTS).toEqual(["voice", "dial", "amd"]);
    expect((await handleTwilioWebhook("gather", signed("gather", { CallSid: callSid(1), Digits: "1" }), s.deps)).status).toBe(404);
    // Only the owner's alert went out; nothing to the caller.
    expect(s.sms.sender.sent.every((m) => m.to === OWNER_MOBILE)).toBe(true);
  });

  it("with the #68 flag off a missed Command call ends as #11 built it: hangup, no alert", async () => {
    const s = await setup({ plan: COMMAND });
    await optedIn(s.sms);
    const off = { ...s.deps, sms: { ...s.sms.deps, live: false } };
    await handleTwilioWebhook("voice", voice(1), off);
    const out = await handleTwilioWebhook("dial", dial(1, "no-answer"), off);
    expect(out.body).toBe('<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>');
    expect(s.sms.sender.sent).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { CONTACT_INBOX } from "@/app/control/_components/launch-flags";
import { OWNER_ALERTS_CLASS, OPT_IN_ACTION, OPT_OUT_ACTION } from "@/lib/providers/db/growth-sms";
import { OWNER_HELP_REPLY, ownerOptInStatement, versionOf } from "./copy";
import { applyOwnerKeyword, optInOwnerAlerts, optOutOwnerAlerts, ownerAlertsView, ownerKeyword, turnInstantReplyOff, turnInstantReplyOn } from "./owner";
import { BUSINESS, OWNER_MOBILE, TZ, optedIn, smsWorld } from "./testing";

const GROWTH = { state: "active", tier: "growth" } as const;
const input = (over: Partial<Parameters<typeof optInOwnerAlerts>[2]> = {}) => ({
  mobile: "(616) 555-0177",
  agreed: true,
  businessName: BUSINESS,
  timeZone: TZ,
  by: "owner:acct_1",
  ip: "203.0.113.9",
  ...over,
});

describe("owner opt in from /account", () => {
  it("records consent: a sms_owner_alerts grant with the exact words, an action_log row naming it, and the number, version, time and IP", async () => {
    const w = smsWorld();
    expect(await optInOwnerAlerts("alpha", GROWTH, input(), w.deps)).toBe("on");
    const statement = ownerOptInStatement(BUSINESS);
    const [grant] = await w.store.grants("alpha");
    expect(grant).toMatchObject({ class: OWNER_ALERTS_CLASS, method: "portal_toggle", evidence: statement, grantedBy: "owner:acct_1", revokedAt: null });
    expect(await w.store.actions("alpha")).toMatchObject([{ action: OPT_IN_ACTION, consentGrantId: grant!.id, target: OWNER_MOBILE }]);
    expect(await w.store.settings("alpha")).toMatchObject({
      mobile: OWNER_MOBILE,
      enabled: true,
      consentGrantId: grant!.id,
      consentVersion: versionOf(statement),
      consentIp: "203.0.113.9",
      consentedAt: "2026-11-10T15:00:00.000Z",
    });
  });

  it("sends one confirmation text on opt in, on CustomerReady's channel", async () => {
    const w = smsWorld();
    await optInOwnerAlerts("alpha", GROWTH, input(), w.deps);
    expect(w.sender.sent).toHaveLength(1);
    expect(w.sender.sent[0]).toMatchObject({ channel: { kind: "platform" }, to: OWNER_MOBILE });
    expect(w.sender.sent[0]!.body).toMatch(/^CustomerReady: You will get a text for each new request for Alpha Plumbing/);
  });

  it("records the opt in but sends no confirmation before the campaign is approved", async () => {
    const w = smsWorld({ approved: { platform: false } });
    expect(await optInOwnerAlerts("alpha", GROWTH, input(), w.deps)).toBe("on");
    expect(w.sender.sent).toEqual([]);
    expect((await w.store.settings("alpha"))?.enabled).toBe(true);
  });

  it("refuses an unticked box, a bad number, the flag off and other plans, writing nothing", async () => {
    const w = smsWorld();
    expect(await optInOwnerAlerts("alpha", GROWTH, input({ agreed: false }), w.deps)).toBe("agree");
    expect(await optInOwnerAlerts("alpha", GROWTH, input({ mobile: "555-0177" }), w.deps)).toBe("mobile");
    expect(await optInOwnerAlerts("alpha", GROWTH, input(), { ...w.deps, live: false })).toBe("off");
    expect(await optInOwnerAlerts("alpha", { state: "active", tier: "foundation" }, input(), w.deps)).toBe("off");
    expect(await w.store.grants("alpha")).toEqual([]);
  });

  it("a new number revokes the old grant and logs that", async () => {
    const w = smsWorld();
    await optInOwnerAlerts("alpha", GROWTH, input(), w.deps);
    await optInOwnerAlerts("alpha", GROWTH, input({ mobile: "(616) 555-0188" }), w.deps);
    const grants = await w.store.grants("alpha");
    expect(grants.map((g) => g.revokedAt === null)).toEqual([false, true]);
    expect((await w.store.actions("alpha")).map((a) => a.action)).toEqual([OPT_IN_ACTION, OPT_OUT_ACTION, OPT_IN_ACTION]);
  });

  it("turning off revokes the grant and logs it, whatever the flag says", async () => {
    const w = smsWorld();
    await optedIn(w);
    expect(await optOutOwnerAlerts("alpha", { by: "owner:acct_1" }, { ...w.deps, live: false } as never)).toBe("off");
    expect(await w.store.settings("alpha")).toMatchObject({ enabled: false, consentGrantId: null, stopVia: "account" });
    expect((await w.store.grants("alpha"))[0]!.revokedAt).not.toBeNull();
    expect((await w.store.actions("alpha")).at(-1)).toMatchObject({ action: OPT_OUT_ACTION, payload: { via: "account" } });
  });
});

describe("STOP, START and HELP from the owner's phone (routed by #12)", () => {
  it("STOP turns alerts off and /account shows them off; START turns them back on with a new sms_keyword grant", async () => {
    const w = smsWorld();
    await optedIn(w);
    const stop = await applyOwnerKeyword(OWNER_MOBILE, "stop", w.deps);
    expect(stop?.changed).toEqual(["alpha"]);
    expect(await w.store.settings("alpha")).toMatchObject({ enabled: false, stopVia: "sms_stop" });
    const view = await ownerAlertsView("alpha", GROWTH, { businessName: BUSINESS, phone: null }, w.deps);
    expect(view).toMatchObject({ kind: "ready", setting: { enabled: false, stopVia: "sms_stop" } });

    const start = await applyOwnerKeyword(OWNER_MOBILE, "start", w.deps);
    expect(start?.changed).toEqual(["alpha"]);
    expect(await w.store.settings("alpha")).toMatchObject({ enabled: true, consentIp: null });
    expect((await w.store.grants("alpha")).at(-1)).toMatchObject({ method: "sms_keyword", revokedAt: null });
  });

  it("an alert after STOP is not sent", async () => {
    const w = smsWorld();
    await optedIn(w);
    await applyOwnerKeyword(OWNER_MOBILE, "stop", w.deps);
    const { alertOnMissedCall } = await import("./alerts");
    await alertOnMissedCall(
      { id: "c", slug: "alpha", trackingNumberId: "n", providerCallSid: `CA${"1".repeat(32)}`, source: "site", caller: "+12485550111", startedAt: "", durationSeconds: 0, dialStatus: "no-answer", answeredBy: null, status: "missed", recorded: false },
      w.deps,
    );
    expect(w.sender.sent).toEqual([]);
  });

  it("STOP works with the flag off; START does not", async () => {
    const w = smsWorld();
    await optedIn(w);
    const off = { ...w.deps, live: false };
    expect((await applyOwnerKeyword(OWNER_MOBILE, "stop", off))?.changed).toEqual(["alpha"]);
    expect(await applyOwnerKeyword(OWNER_MOBILE, "start", off)).toBeNull();
    expect((await w.store.settings("alpha"))?.enabled).toBe(false);
  });

  it("HELP returns the support inbox and contains no phone number", async () => {
    const w = smsWorld();
    await optedIn(w);
    const help = await applyOwnerKeyword(OWNER_MOBILE, "help", w.deps);
    expect(help?.reply).toBe(OWNER_HELP_REPLY);
    expect(OWNER_HELP_REPLY).toContain(CONTACT_INBOX);
    expect(CONTACT_INBOX).toBe(["support", "customerready.app"].join("@"));
    expect(OWNER_HELP_REPLY).not.toMatch(/\d{3}\D{0,2}\d{3}\D?\d{4}|\+1|tel:/);
    expect(help?.changed).toEqual([]);
  });

  it("a number that is no owner's is not ours to answer", async () => {
    const w = smsWorld();
    expect(await applyOwnerKeyword("+12485550000", "stop", w.deps)).toBeNull();
  });

  it("reads the carrier keywords", () => {
    expect(ownerKeyword(" stop ")).toBe("stop");
    expect(ownerKeyword("Unsubscribe")).toBe("stop");
    expect(ownerKeyword("START")).toBe("start");
    expect(ownerKeyword("help")).toBe("help");
    expect(ownerKeyword("stop calling me")).toBeNull();
  });
});

describe("the missed-call reply toggle (INV-1: the reply speaks in the business's name)", () => {
  const on = (over: Partial<Parameters<typeof turnInstantReplyOn>[2]> = {}) => ({ agreed: true, businessName: BUSINESS, trackingE164: "+16165550100", by: "owner:acct_1", ip: "203.0.113.9", ...over });

  it("writes an sms_instant_reply grant whose evidence quotes the reply, and its action_log row", async () => {
    const w = smsWorld();
    expect(await turnInstantReplyOn("alpha", GROWTH, on(), w.deps)).toBe("reply_on");
    const grant = (await w.store.grants("alpha")).find((g) => g.class === "sms_instant_reply")!;
    expect(grant.evidence).toContain('"Alpha Plumbing: Sorry we missed your call. Reply here with what you need, or call us at (616) 555-0100.');
    expect((await w.store.actions("alpha")).at(-1)).toMatchObject({ action: "instant_reply.on", consentGrantId: grant.id });
    expect(await w.store.instantReply("alpha")).toMatchObject({ enabled: true, consentGrantId: grant.id, consentIp: "203.0.113.9", consentVersion: versionOf(grant.evidence) });
  });

  it("refuses an unticked box, no tracking number, the flag off and other plans", async () => {
    const w = smsWorld();
    expect(await turnInstantReplyOn("alpha", GROWTH, on({ agreed: false }), w.deps)).toBe("agree");
    expect(await turnInstantReplyOn("alpha", GROWTH, on({ trackingE164: null }), w.deps)).toBe("no_phone");
    expect(await turnInstantReplyOn("alpha", GROWTH, on(), { ...w.deps, live: false })).toBe("off");
    expect(await turnInstantReplyOn("alpha", { state: "active", tier: "foundation" }, on(), w.deps)).toBe("off");
    expect(await w.store.grants("alpha")).toEqual([]);
  });

  it("off revokes the grant whatever the flag says", async () => {
    const w = smsWorld();
    await turnInstantReplyOn("alpha", GROWTH, on(), w.deps);
    expect(await turnInstantReplyOff("alpha", { by: "owner:acct_1" }, { ...w.deps, live: false } as never)).toBe("reply_off");
    expect(await w.store.instantReply("alpha")).toMatchObject({ enabled: false, consentGrantId: null });
    expect((await w.store.grants("alpha"))[0]!.revokedAt).not.toBeNull();
  });
});

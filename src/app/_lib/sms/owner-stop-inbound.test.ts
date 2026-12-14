import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GROWTH_SMS_ALERTS_LIVE } from "@/app/_lib/growth-sms/flag";
import { alertOwner } from "@/app/_lib/growth-sms/alerts";
import { OWNER_HELP_REPLY, OWNER_START_REPLY, OWNER_STOP_REPLY } from "@/app/_lib/growth-sms/copy";
import { optOutOwnerAlerts } from "@/app/_lib/growth-sms/owner";
import { OWNER_MOBILE, optedIn, smsWorld as alertWorld } from "@/app/_lib/growth-sms/testing";
import { POST as smsPost } from "@/app/api/telephony/twilio/sms/route";
import { SMS_TEXT_BACK_LIVE } from "./flag";
import { BUSINESS, MAIN_SID, MAIN_TOKEN, messageSid, signedSms, smsWorld, SUB_TOKEN } from "./testing";
import { handleInboundSms, handleTextBackKeypress } from "./webhook";

/**
 * Issue #68, "Owner STOP turns alerts off", end to end: a signed, simulated
 * inbound text to CustomerReady's own alert number reaches
 * `applyOwnerKeyword` through the real inbound handler. The sender is a
 * fake; nothing reaches Twilio, and no flag changes on main.
 */

/** CustomerReady's alert number: in the main account, and no tracking number. */
const ALERT_NUMBER = "+16165550199";

const toAlertNumber = (body: string, opts: { from?: string; account?: string; token?: string; to?: string } = {}) =>
  signedSms(
    "sms",
    { MessageSid: messageSid(9), From: opts.from ?? OWNER_MOBILE, To: opts.to ?? ALERT_NUMBER, Body: body, NumSegments: "1" },
    { account: opts.account ?? MAIN_SID, token: opts.token ?? MAIN_TOKEN },
  );

async function setup(opts: { textingLive?: boolean; alertsLive?: boolean; approved?: boolean } = {}) {
  const texting = await smsWorld();
  const alerts = alertWorld({ approved: { platform: opts.approved ?? false } });
  await optedIn(alerts, "alpha");
  await optedIn(alerts, "beta");
  const owners = { ...alerts.deps, live: opts.alertsLive ?? true };
  const deps = { ...texting.deps, live: opts.textingLive ?? true, ownerAlerts: owners };
  return { texting, alerts, deps, owners };
}

const enabled = async (w: Awaited<ReturnType<typeof setup>>, slug: string) => (await w.alerts.store.settings(slug))?.enabled;

describe("on main, the route stays dark", () => {
  it("both flags are false, and a signed owner STOP to the production route gets 404", async () => {
    expect(GROWTH_SMS_ALERTS_LIVE).toBe(false);
    expect(SMS_TEXT_BACK_LIVE).toBe(false);
    const req = toAlertNumber("STOP");
    const res = await smsPost(
      new NextRequest("https://control.example.test/api/telephony/twilio/sms", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": req.signature },
        body: new URLSearchParams(req.params).toString(),
      }),
    );
    expect(res.status).toBe(404);
  });
});

describe("a STOP whose opt out cannot be saved (GROWTH_SMS_ALERTS_LIVE on)", () => {
  const broken = async (alertsLive = true) => {
    const w = await setup({ alertsLive });
    const optOut = w.alerts.store.optOut.bind(w.alerts.store);
    w.alerts.store.optOut = async () => {
      throw new Error("write failed");
    };
    const deps = { ...w.deps, ownerAlerts: { ...w.owners, unsavedStops: w.texting.sms } };
    const recover = () => {
      w.alerts.store.optOut = optOut;
    };
    return { ...w, deps, recover };
  };

  it("is recorded, and applied before the next alert instead of sending it", async () => {
    const w = await broken();
    expect((await handleInboundSms(toAlertNumber("STOP"), w.deps)).status).toBe(200);
    expect(w.texting.sms.consentRows.map((r) => r.event)).toEqual(["opt_out", "opt_out"]);
    w.recover();
    const out = await alertOwner("alpha", { trigger: "inbound_text", ref: "after-stop", caller: null }, w.deps.ownerAlerts);
    expect(out).toMatchObject({ kind: "settled", row: { status: "skipped", skipReason: "not_opted_in" } });
    expect(await enabled(w, "alpha")).toBe(false);
  });

  it("answers 503, not 200, when it cannot be recorded either", async () => {
    const w = await broken();
    w.texting.sms.appendConsent = async () => {
      throw new Error("write failed");
    };
    expect((await handleInboundSms(toAlertNumber("STOP"), w.deps)).status).toBe(503);
  });

  it("with the flag off, records nothing and answers as before", async () => {
    const w = await broken(false);
    expect((await handleInboundSms(toAlertNumber("STOP"), w.deps)).status).toBe(200);
    expect(w.texting.sms.consentRows).toHaveLength(0);
  });
});

describe("an owner STOP whose number lookup fails (#755)", () => {
  const send = async (flags: { textingLive: boolean; alertsLive: boolean }, body = "STOP") => {
    const w = await setup(flags);
    w.deps.calls.numberByE164 = async () => {
      throw new Error("lookup failed");
    };
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await handleInboundSms(toAlertNumber(body), w.deps);
    const logged = error.mock.calls.map((c) => String(c[0]));
    error.mockRestore();
    return { status: res.status, logged };
  };

  it("with only owner alerts on, logs and answers 503", async () => {
    const out = await send({ textingLive: false, alertsLive: true });
    expect(out.status).toBe(503);
    expect(out.logged).toEqual([expect.stringContaining("STOP not handled, number lookup failed")]);
  });

  it("answers as before with the alerts flag off, and for a message that is not a STOP", async () => {
    expect(await send({ textingLive: false, alertsLive: false })).toEqual({ status: 404, logged: [] });
    // Texting on already answered 503 for a STOP before #755.
    expect((await send({ textingLive: true, alertsLive: false })).status).toBe(503);
    expect(await send({ textingLive: false, alertsLive: true }, "hello")).toEqual({ status: 200, logged: [] });
  });
});

describe("an owner's STOP texted to CustomerReady's alert number (simulated, signed)", () => {
  it("turns alerts off for every business on that mobile, logs sms_stop, and sends no text", async () => {
    const w = await setup();
    expect(await enabled(w, "alpha")).toBe(true);
    const out = await handleInboundSms(toAlertNumber("Stop."), w.deps);
    expect(out).toMatchObject({ status: 200, xml: true });
    // The campaign is not approved: the change is recorded, nothing is answered.
    expect(out.body).not.toContain("<Message>");
    expect(await enabled(w, "alpha")).toBe(false);
    expect(await enabled(w, "beta")).toBe(false);
    const stops = (await w.alerts.store.actions("alpha")).filter((a) => a.payload.via === "sms_stop");
    expect(stops).toHaveLength(1);
    expect(w.alerts.sender.sent).toEqual([]);
    // Not a customer's text: no tracking-number inbox row, no customer consent row.
    expect(w.texting.sms.messageRows).toHaveLength(0);
    expect(w.texting.sms.consentRows).toHaveLength(0);
  });

  it("when one business's opt-out cannot be written, the others are still turned off, and nothing is answered", async () => {
    const w = await setup({ approved: true });
    const optOut = w.alerts.store.optOut.bind(w.alerts.store);
    w.alerts.store.optOut = async (slug, args) => {
      if (slug === "alpha") throw new Error("write failed");
      return optOut(slug, args);
    };
    const out = await handleInboundSms(toAlertNumber("STOP"), w.deps);
    expect(out.body).not.toContain("<Message>");
    expect(await enabled(w, "beta")).toBe(false);
  });

  it("works with texting off and owner alerts on, and with alerts off and texting on", async () => {
    for (const flags of [
      { textingLive: false, alertsLive: true },
      { textingLive: true, alertsLive: false },
    ]) {
      const w = await setup(flags);
      expect((await handleInboundSms(toAlertNumber("“STOP”"), w.deps)).status).toBe(200);
      expect(await enabled(w, "alpha")).toBe(false);
    }
  });

  it("answers with the owner STOP reply only once the CustomerReady campaign is approved", async () => {
    const w = await setup({ approved: true });
    const out = await handleInboundSms(toAlertNumber("STOP"), w.deps);
    expect(out.body).toContain("<Message>");
    expect(out.body).toContain(OWNER_STOP_REPLY.slice(0, 30));
    expect(await enabled(w, "alpha")).toBe(false);
  });

  it("when the campaign lookup throws, STOP is still recorded and nothing is answered", async () => {
    const w = await setup({ approved: true });
    w.owners.seam.sender.campaignApproved = async () => {
      throw new Error("lookup down");
    };
    const out = await handleInboundSms(toAlertNumber("STOP"), w.deps);
    expect(out.body).not.toContain("<Message>");
    expect(await enabled(w, "alpha")).toBe(false);
    expect(w.alerts.sender.sent).toEqual([]);
  });

  it("START turns alerts back on only while owner alerts are live; HELP changes nothing", async () => {
    const w = await setup({ approved: true });
    await handleInboundSms(toAlertNumber("STOP"), w.deps);
    expect((await handleInboundSms(toAlertNumber("help"), w.deps)).body).toContain(OWNER_HELP_REPLY.slice(0, 30));
    expect(await enabled(w, "alpha")).toBe(false);

    const dark = { ...w.deps, ownerAlerts: { ...w.owners, live: false } };
    expect((await handleInboundSms(toAlertNumber("START"), dark)).body).not.toContain("<Message>");
    expect(await enabled(w, "alpha")).toBe(false);

    expect((await handleInboundSms(toAlertNumber("START"), w.deps)).body).toContain(OWNER_START_REPLY.slice(0, 30));
    expect(await enabled(w, "alpha")).toBe(true);
  });
});

describe("a START delivered again (#68)", () => {
  it("does not turn alerts back on after a later STOP, and is not answered; a new START does", async () => {
    const w = await setup({ approved: true });
    const text = (body: string, sid: number) => signedSms("sms", { MessageSid: messageSid(sid), From: OWNER_MOBILE, To: ALERT_NUMBER, Body: body, NumSegments: "1" }, { account: MAIN_SID, token: MAIN_TOKEN });
    await handleInboundSms(text("STOP", 1), w.deps);
    await handleInboundSms(text("START", 2), w.deps);
    expect(await enabled(w, "alpha")).toBe(true);
    await handleInboundSms(text("STOP", 3), w.deps);
    expect(await enabled(w, "alpha")).toBe(false);

    const again = await handleInboundSms(text("START", 2), w.deps);
    expect(again.body).not.toContain("<Message>");
    expect(await enabled(w, "alpha")).toBe(false);
    expect(await enabled(w, "beta")).toBe(false);

    expect((await handleInboundSms(text("START", 4), w.deps)).body).toContain(OWNER_START_REPLY.slice(0, 30));
    expect(await enabled(w, "alpha")).toBe(true);
  });

  it("on two businesses, one already on at the first START, turns neither back on after a STOP", async () => {
    const w = await setup({ approved: true });
    const text = (body: string, sid: number) => signedSms("sms", { MessageSid: messageSid(sid), From: OWNER_MOBILE, To: ALERT_NUMBER, Body: body, NumSegments: "1" }, { account: MAIN_SID, token: MAIN_TOKEN });
    await optOutOwnerAlerts("beta", { by: "owner@beta.test" }, w.owners);
    await handleInboundSms(text("START", 2), w.deps);
    expect([await enabled(w, "alpha"), await enabled(w, "beta")]).toEqual([true, true]);
    await handleInboundSms(text("STOP", 3), w.deps);
    expect([await enabled(w, "alpha"), await enabled(w, "beta")]).toEqual([false, false]);

    const again = await handleInboundSms(text("START", 2), w.deps);
    expect(again.body).not.toContain("<Message>");
    expect([await enabled(w, "alpha"), await enabled(w, "beta")]).toEqual([false, false]);
  });
});

describe("what is not an owner keyword is left alone", () => {
  it("a forged signature is 403 and changes nothing", async () => {
    const w = await setup();
    expect((await handleInboundSms(toAlertNumber("STOP", { token: "wrong-token-0123456789abc" }), w.deps)).status).toBe(403);
    expect((await handleInboundSms({ ...toAlertNumber("STOP"), signature: null }, w.deps)).status).toBe(403);
    expect(await enabled(w, "alpha")).toBe(true);
  });

  it("with both flags off the handler answers 404 before reading anything", async () => {
    const w = await setup({ textingLive: false, alertsLive: false });
    expect((await handleInboundSms(toAlertNumber("STOP"), w.deps)).status).toBe(404);
    expect(await enabled(w, "alpha")).toBe(true);
  });

  it("the keypress route does not open for owner alerts", async () => {
    const w = await setup({ textingLive: false, alertsLive: true });
    expect((await handleTextBackKeypress(signedSms("textback", { Digits: "1", From: OWNER_MOBILE, To: BUSINESS }), w.deps)).status).toBe(404);
  });

  it("a STOP from a mobile no owner registered, or a plain message from an owner, changes nothing", async () => {
    const w = await setup({ approved: true });
    const stranger = await handleInboundSms(toAlertNumber("STOP", { from: "+16165550123" }), w.deps);
    expect(stranger.body).not.toContain("<Message>");
    const chat = await handleInboundSms(toAlertNumber("Stop sending these please"), w.deps);
    expect(chat.body).not.toContain("<Message>");
    expect(await enabled(w, "alpha")).toBe(true);
  });

  it("a STOP signed by a client subaccount, or sent to a tracking number, is the customer path, not the owner's", async () => {
    const w = await setup();
    await handleInboundSms(toAlertNumber("STOP", { account: `AC${"b".repeat(32)}`, token: SUB_TOKEN }), w.deps);
    await handleInboundSms(toAlertNumber("STOP", { to: BUSINESS }), w.deps);
    expect(await enabled(w, "alpha")).toBe(true);
  });

  it("with texting off, a customer's text to a tracking number records nothing", async () => {
    const w = await setup({ textingLive: false, alertsLive: true });
    const out = await handleInboundSms(signedSms("sms", { MessageSid: messageSid(1), From: "+16165550177", To: BUSINESS, Body: "STOP" }), w.deps);
    expect(out.status).toBe(200);
    expect(w.texting.sms.consentRows).toHaveLength(0);
    expect(w.texting.sms.messageRows).toHaveLength(0);
  });
});

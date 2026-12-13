import { describe, expect, it } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SmsSection, smsMessage } from "./sms";
import { OpsSmsSection } from "../ops/prospects/[slug]/sms-section";
import { ownerSmsView } from "@/app/_lib/sms/owner";
import { opsSmsView, opsSmsViewIfLive, opsSpikesIfLive } from "@/app/_lib/sms/ops";
import { OpsSpikesSection } from "@/app/control/ops/businesses/command/spikes-section";
import { SMS_LIVE_NOW } from "@/app/_lib/sms/wiring";
import { OWNER_MESSAGES } from "@/app/_lib/sms/copy";
import { handleInboundSms } from "@/app/_lib/sms/webhook";
import { BUSINESS, CUSTOMER, OTHER, messageSid, signedSms, smsWorld } from "@/app/_lib/sms/testing";

const noop = async () => {};
const actions = { replyAction: noop, templateAction: noop, templateOffAction: noop };
const TZ = "America/Detroit";
const TELLS = /\u2014|seamless|robust|elevate|unlock|delve|not just/i;

async function busy() {
  const w = await smsWorld();
  await handleInboundSms(signedSms("sms", { MessageSid: messageSid(1), From: CUSTOMER, To: BUSINESS, Body: "Can you come Thursday?" }), w.deps);
  await handleInboundSms(signedSms("sms", { MessageSid: messageSid(2), From: OTHER, To: BUSINESS, Body: "STOP" }), w.deps);
  await w.sms.recordAlert("kent-plumbing", { resource: "texts", kind: "owner_80", key: "2026-11-01", count: 800, baseline: 1000, at: new Date("2026-11-10T20:00:00Z") });
  await w.sms.recordAlert("kent-plumbing", { resource: "texts", kind: "spike", key: "2026-11-10", count: 90, baseline: 8, at: new Date("2026-11-10T20:00:00Z") });
  return w;
}

describe("SmsSection in /account", () => {
  it("renders nothing while hidden or unread", () => {
    expect(renderToStaticMarkup(h(SmsSection, { view: { kind: "hidden" }, timeZone: TZ, ...actions }))).toBe("");
    expect(renderToStaticMarkup(h(SmsSection, { view: null, timeZone: TZ, ...actions }))).toBe("");
  });

  it("shows the inbox with a reply form, an opted-out thread without one, the 80% notice and the approved text", async () => {
    const w = await busy();
    const view = await ownerSmsView(w.tenant, w.deps);
    const html = renderToStaticMarkup(h(SmsSection, { view, timeZone: TZ, ...actions, message: smsMessage("sent") }));
    expect(html).toContain("Can you come Thursday?");
    expect(html).toContain('name="to" value="+16165550177"');
    expect(html).toContain(OWNER_MESSAGES.suppressed);
    expect(html).toContain("You have used 800 of your 1,000 included texts this billing period");
    expect(html).toContain("Approved. Texts can send.");
    expect(html).toContain("Hi, this is Kent Plumbing. Sorry we missed you.");
    expect(html).not.toMatch(/twilio/i);
    expect(html).not.toMatch(TELLS);
    // The spike alert is for support, never shown to the owner.
    expect(html).not.toMatch(/spike/i);
  });

  it("maps only known outcomes", () => {
    expect(smsMessage("nope")).toBeUndefined();
    expect(smsMessage("suppressed")).toEqual({ tone: "error", line: OWNER_MESSAGES.suppressed });
  });
});

describe("OpsSmsSection in /ops", () => {
  it("is read only: registration, the spike flag, alerts, consent and threads, and no form", async () => {
    const w = await busy();
    await w.sms.setRegistration("kent-plumbing", { status: "rejected", reason: "Website lacks SMS terms", fault: "ours", at: new Date("2026-11-10T20:00:00Z") });
    const html = renderToStaticMarkup(h(OpsSmsSection, { view: await opsSmsView("kent-plumbing", w.sms), timeZone: TZ, live: false }));
    expect(html).toContain("SMS_TEXT_BACK_LIVE is false");
    expect(html).toContain("Usage spike flagged.");
    expect(html).toContain("Website lacks SMS terms");
    expect(html).toContain("Ours (a resubmit is not billed)");
    expect(html).toContain("opt_out (keyword_stop)");
    expect(html).toContain("(opted out)");
    expect(html).not.toContain("<form");
    expect(html).not.toContain("<textarea");
  });

  it("the registration card is label/value pairs, like the other /ops cards, so the grid never runs labels and values together", async () => {
    const w = await busy();
    await w.sms.setRegistration("kent-plumbing", { status: "rejected", reason: "Website lacks SMS terms", fault: "customer", at: new Date("2026-11-10T20:00:00Z") });
    const html = renderToStaticMarkup(h(OpsSmsSection, { view: await opsSmsView("kent-plumbing", w.sms), timeZone: TZ, live: true }));
    const card = /<dl class="ops-kv">([\s\S]*?)<\/dl>/.exec(html)![1]!;
    // Every child of the grid is one pair: a div holding a dt then a dd.
    const pairs = card.match(/<div><dt>[^<]*<\/dt><dd[^>]*>[\s\S]*?<\/dd><\/div>/g) ?? [];
    expect(pairs.length).toBe(5);
    expect(card.replace(/<div><dt>[^<]*<\/dt><dd[^>]*>[\s\S]*?<\/dd><\/div>/g, "")).toBe("");
    expect(pairs.map((p) => /<dt>([^<]*)<\/dt>/.exec(p)![1])).toEqual(["Registration", "Subaccount", "Rejected because", "Whose mistake", "Missed call text"]);
  });

  it("lifecycle and consent times read in the business's zone, like the thread bubbles, and metering amounts carry a dollar sign", async () => {
    const w = await busy();
    await w.sms.logStep("kent-plumbing", { step: "number_released", target: `PN${"1".repeat(32)}`, at: new Date("2026-11-10T20:00:00Z") });
    await w.sms.recordLedger("kent-plumbing", { kind: "overage", periodKey: "2026-11-01", lineItem: "Text messaging", units: 10, unitCents: 3, billable: true, at: new Date("2026-11-10T20:00:00Z") });
    const html = renderToStaticMarkup(h(OpsSmsSection, { view: await opsSmsView("kent-plumbing", w.sms), timeZone: TZ, live: true }));
    // 20:00 UTC is 3:00 PM in Detroit.
    expect(html).toContain("Nov 10, 2026, 3:00 PM number_released");
    expect(html).toMatch(/Nov 10, 2026, 3:0\d PM \(616\) 555-0188 opt_out \(keyword_stop\)/);
    expect(html).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
    expect(html).toContain("Text messaging: 10 at $0.03 = $0.30");
  });

  it("reads nothing while texting is dark, the way #154's /ops call tracking does", async () => {
    expect(SMS_LIVE_NOW).toBe(false);
    let touched = false;
    const store = () => {
      touched = true;
      throw new Error("store read while dark");
    };
    expect(await opsSmsViewIfLive("kent-plumbing", SMS_LIVE_NOW, store)).toBeNull();
    expect(touched).toBe(false);
    const w = await busy();
    expect((await opsSmsViewIfLive("kent-plumbing", true, () => w.sms))?.kind).toBe("ready");
  });

  it("says when the store cannot be read", () => {
    expect(renderToStaticMarkup(h(OpsSmsSection, { view: { kind: "error" }, timeZone: TZ, live: false }))).toContain("Migration 0050 is not applied");
  });

  it("the usage spikes list reads nothing while texting is dark, and lists every tenant's spike with a link when live", async () => {
    let touched = false;
    const dark = () => {
      touched = true;
      throw new Error("store read while dark");
    };
    expect(await opsSpikesIfLive(SMS_LIVE_NOW, dark)).toBeNull();
    expect(await opsSpikesIfLive(false, dark)).toBeNull();
    expect(touched).toBe(false);
    const w = await busy();
    const now = new Date("2026-12-02T12:00:00Z");
    await w.sms.recordAlert("kent-plumbing", { resource: "texts", kind: "spike", key: "2026-11-30", count: 60, baseline: 6, at: new Date("2026-12-01T15:00:00Z") });
    const view = await opsSpikesIfLive(true, () => w.sms, now);
    expect(view?.kind).toBe("ready");
    const html = renderToStaticMarkup(h(OpsSpikesSection, { view: view!, timeZone: TZ }));
    expect(html).toContain('href="/ops/prospects/kent-plumbing"');
    expect(html).toContain("60 vs 6 a day");
    expect(html).toContain("Texts");
    expect(await opsSpikesIfLive(true, () => ({ spikeAlertsSince: async () => Promise.reject(new Error("x")) }) as never, now)).toEqual({ kind: "error" });
    expect(renderToStaticMarkup(h(OpsSpikesSection, { view: { kind: "ready", spikes: [] }, timeZone: TZ }))).toContain("No spikes");
  });
});

describe("usage notice on /account (issue #62, Dec 13 decision)", () => {
  it("makes no invoice claim", async () => {
    const { usageNotice } = await import("@/app/_lib/sms/copy");
    for (const r of ["texts", "call_minutes"] as const) {
      const line = usageNotice(r, 800, 1000);
      expect(line).not.toMatch(/invoice|billed/i);
      expect(line).toContain("Nothing stops working.");
    }
  });
});

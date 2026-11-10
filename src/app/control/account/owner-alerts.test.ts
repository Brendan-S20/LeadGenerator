import { describe, expect, it } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { OwnerAlertsSection, ownerAlertsMessage } from "./owner-alerts";
import { ownerAlertsView } from "@/app/_lib/growth-sms/owner";
import { OWNER_OPT_IN_CHECKBOX_TEXT, ownerOptInStatement } from "@/app/_lib/growth-sms/copy";
import { BUSINESS, optedIn, smsWorld } from "@/app/_lib/growth-sms/testing";
import { provisionSiteNumber } from "@/app/_lib/call-tracking/owner";
import { OWNER_PHONE, world } from "@/app/_lib/call-tracking/testing";

const noop = async () => {};
const actions = { onAction: noop, offAction: noop, numberAction: noop };
const TZ = "America/Detroit";
const GROWTH = { state: "active", tier: "growth" } as const;
const owner = { businessName: BUSINESS, phone: OWNER_PHONE };
const TELLS = /\u2014|seamless|robust|elevate|unlock|delve|not just/i;

describe("OwnerAlertsSection", () => {
  it("renders nothing while hidden, unread, or with the flag off", async () => {
    expect(renderToStaticMarkup(h(OwnerAlertsSection, { view: { kind: "hidden" }, timeZone: TZ, ...actions }))).toBe("");
    expect(renderToStaticMarkup(h(OwnerAlertsSection, { view: null, timeZone: TZ, ...actions }))).toBe("");
    const w = smsWorld({ live: false });
    expect(await ownerAlertsView("alpha", GROWTH, owner, w.deps)).toEqual({ kind: "hidden" });
  });

  it("off: a mobile field and an unticked, required box carrying the exact words stored as consent", async () => {
    const w = smsWorld();
    const html = renderToStaticMarkup(h(OwnerAlertsSection, { view: await ownerAlertsView("alpha", GROWTH, owner, w.deps), timeZone: TZ, ...actions }));
    expect(html).toContain('name="mobile"');
    expect(html).toMatch(/<input type="checkbox" required="" name="agree" value="yes"\/>/);
    expect(html).not.toMatch(/checked/);
    // The mobile field is empty: the business phone (the forwarded line) is never offered as the owner's mobile.
    expect(html).toMatch(/<input id="alerts-mobile"[^>]*value=""/);
    expect(html).toContain(ownerOptInStatement().replace(/&/g, "&amp;"));
    expect(html).toContain("Turn on text alerts");
    expect(html).not.toMatch(TELLS);
  });

  it("on: shows where alerts go and the off button; while the campaign waits, says so", async () => {
    const w = smsWorld({ approved: { platform: false } });
    await optedIn(w);
    const html = renderToStaticMarkup(h(OwnerAlertsSection, { view: await ownerAlertsView("alpha", GROWTH, owner, w.deps), timeZone: TZ, ...actions }));
    expect(html).toContain("Alerts go to <strong>(616) 555-0177</strong>");
    expect(html).toContain("Turn off text alerts");
    expect(html).toContain("Alerts start once our texting registration is approved.");
  });

  it("Growth sees its one tracking number and no call log; Command manages its number elsewhere", async () => {
    const w = smsWorld();
    const ct = world();
    const none = renderToStaticMarkup(h(OwnerAlertsSection, { view: await ownerAlertsView("alpha", GROWTH, owner, { ...w.deps, numbers: ct.store }), timeZone: TZ, ...actions }));
    expect(none).toContain("Get my tracking number");
    await provisionSiteNumber("alpha", GROWTH, { phone: OWNER_PHONE }, { ...ct.deps, growthLive: true });
    const html = renderToStaticMarkup(h(OwnerAlertsSection, { view: await ownerAlertsView("alpha", GROWTH, owner, { ...w.deps, numbers: ct.store }), timeZone: TZ, ...actions }));
    expect(html).toContain("(616) 555-0100");
    expect(html).not.toMatch(/Call log|calls-table|CSV/);
    const command = await ownerAlertsView("alpha", { state: "active", tier: "command" }, owner, { ...w.deps, numbers: ct.store });
    expect(command).toMatchObject({ kind: "ready", growthNumber: null });
  });

  it("links the Terms and the Privacy policy right after the consent wording, outside the label so a tap on a link never ticks the box", async () => {
    const w = smsWorld();
    const html = renderToStaticMarkup(h(OwnerAlertsSection, { view: await ownerAlertsView("alpha", GROWTH, owner, w.deps), timeZone: TZ, ...actions }));
    expect(html).toMatch(/<a href="https:\/\/customerready\.app\/terms"[^>]*>https:\/\/customerready\.app\/terms<\/a>/);
    expect(html).toMatch(/<a href="https:\/\/customerready\.app\/privacy"[^>]*>https:\/\/customerready\.app\/privacy<\/a>/);
    const label = /<label class="alerts-agree">[\s\S]*?<\/label>/.exec(html)?.[0] ?? "";
    expect(label).toContain("Reply HELP for help. Reply STOP to opt out.");
    expect(label).not.toContain("<a ");
    const afterLabel = html.slice(html.indexOf(label) + label.length);
    expect(afterLabel.indexOf("customerready.app/terms")).toBeLessThan(afterLabel.indexOf("Turn on text alerts"));
    expect(afterLabel.indexOf("customerready.app/privacy")).toBeLessThan(afterLabel.indexOf("Turn on text alerts"));
  });

  it("the words the owner sees around the box read exactly as the checkbox text (B5 in the Terms' words), links included", async () => {
    const w = smsWorld();
    const html = renderToStaticMarkup(h(OwnerAlertsSection, { view: await ownerAlertsView("alpha", GROWTH, owner, w.deps), timeZone: TZ, ...actions }));
    const from = html.indexOf('<label class="alerts-agree">');
    const to = html.indexOf("<button", from);
    const seen = html
      .slice(from, to)
      .replace(/<[^>]+>/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/\s+/g, " ")
      .trim();
    expect(seen).toBe(OWNER_OPT_IN_CHECKBOX_TEXT);
  });

  it("there is one checkbox: the owner alert opt-in; the missed-call press-1 text is #158's", async () => {
    const w = smsWorld();
    const ct = world();
    await provisionSiteNumber("alpha", GROWTH, { phone: OWNER_PHONE }, { ...ct.deps, growthLive: true });
    const html = renderToStaticMarkup(h(OwnerAlertsSection, { view: await ownerAlertsView("alpha", GROWTH, owner, { ...w.deps, numbers: ct.store }), timeZone: TZ, ...actions }));
    expect(html.match(/type="checkbox"/g)).toHaveLength(1);
    expect(html).not.toMatch(/press 1|missed-call texts/i);
  });

  it("messages come from fixed copy only", () => {
    expect(ownerAlertsMessage("on")).toEqual({ tone: "ok", line: "Text alerts are on." });
    expect(ownerAlertsMessage("agree")?.tone).toBe("error");
    expect(ownerAlertsMessage("<script>")).toBeUndefined();
  });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as copy from "./copy";
import { GROWTH_ALLOWANCE, overage, usageAlertDue } from "./allowance";
import { GROWTH_SMS_ALERTS_LIVE } from "./flag";
import { ALERTS_MAX_PER_DAY, SMS_LINES } from "@/app/_lib/legal/tenant";
import { SMS_BODY_MAX } from "@/lib/providers/telephony";

const TELLS = /\u2014|seamless|robust|elevate|unlock|delve|not just/i;
const LONG_NAME = "Northern Michigan Heating and Cooling Company";

describe("growth SMS copy", () => {
  it("has no em dashes or filler, and is marked approved by compliance (ruling 2026-11-13)", () => {
    const strings = Object.values(copy).filter((v): v is string => typeof v === "string");
    const built = [
      copy.ownerOptInStatement(),
      copy.ownerConfirmationText(LONG_NAME),
      copy.missedCallAlertText({ businessName: LONG_NAME, caller: "(248) 555-0111", time: "10:00 AM" }),
    ];
    for (const s of [...strings, ...built]) expect(s).not.toMatch(TELLS);
    expect(copy.GROWTH_SMS_COPY_STATUS).toBe("approved");
  });

  it("carries none of the missed-call press-1 wording, which is #158's", () => {
    expect(Object.keys(copy).filter((k) => /prompt|instant|reply_?(on|off)|keypress/i.test(k))).toEqual([]);
  });

  it("every text fits two segments with a long business name", () => {
    for (const s of [
      copy.ownerConfirmationText(LONG_NAME),
      copy.missedCallAlertText({ businessName: LONG_NAME, caller: "(248) 555-0111", time: "10:00 AM" }),
      copy.inboundTextAlertText({ businessName: LONG_NAME, caller: "(248) 555-0111", time: "10:00 AM" }),
      copy.formAlertText({ businessName: LONG_NAME, time: "10:00 AM" }),
      copy.OWNER_HELP_REPLY,
      copy.OWNER_STOP_REPLY,
      copy.OWNER_START_REPLY,
    ]) {
      expect(s.length).toBeLessThanOrEqual(SMS_BODY_MAX);
    }
  });
});

describe("the opt-in checkbox is the B5 message flow, in the Terms' words, exactly", () => {
  // Section B5 of the outside-waits guide, the flow for the CustomerReady campaign, with its frequency
  // and keyword lines in the Terms' own words (Brendan, Nov 10 2026 9:31 AM ET, on PR #157).
  // A screen that differs from the submitted flow risks Twilio 30925.
  const B5 =
    "Text me alerts from CustomerReady about missed calls, new texts and new requests for my business. Up to 20 texts a day. Msg & data rates may apply. Reply HELP for help. Reply STOP to opt out. Terms: https://customerready.app/terms Privacy: https://customerready.app/privacy";

  it("is exactly the B5 text, links included, and that is what the grant stores", () => {
    expect(copy.OWNER_OPT_IN_CHECKBOX_TEXT).toBe(B5);
    expect(copy.ownerOptInEvidence()).toBe(B5);
    expect(`${copy.ownerOptInStatement()} Terms: ${copy.TERMS_URL} Privacy: ${copy.PRIVACY_URL}`).toBe(B5);
  });

  it("links the product's own Terms and Privacy policy", () => {
    expect(copy.TERMS_URL).toBe("https://customerready.app/terms");
    expect(copy.PRIVACY_URL).toBe("https://customerready.app/privacy");
    expect(B5).toContain("Terms: https://customerready.app/terms");
    expect(B5).toContain("Privacy: https://customerready.app/privacy");
  });

  it("its frequency, rates and keyword lines are the Terms' own, word for word", () => {
    const alertsToYou = readFileSync(join(process.cwd(), "docs/legal/terms.md"), "utf8").split("\n").find((l) => l.startsWith("**Alerts to you.**")) ?? "";
    for (const line of [SMS_LINES.ALERTS_FREQUENCY, SMS_LINES.RATES, SMS_LINES.HELP_STOP]) {
      expect(B5, line).toContain(line);
      // The Terms bold the two keywords; the checkbox keeps them plain. Same words either way.
      const termsLine = line === SMS_LINES.HELP_STOP ? "Reply **HELP** for help. Reply **STOP** to opt out." : line;
      expect(alertsToYou, line).toContain(termsLine);
    }
    expect(B5).not.toContain("**");
    expect(B5).not.toMatch(/messages a day|HELP for help, STOP/);
  });

  it("its daily cap is the one the legal pages, the alert sender and the campaign share", () => {
    expect(B5).toContain(`Up to ${ALERTS_MAX_PER_DAY} texts a day.`);
    expect(GROWTH_ALLOWANCE.ownerAlertsPerDay).toBe(ALERTS_MAX_PER_DAY);
    expect(SMS_LINES.ALERTS_FREQUENCY).toBe(`Up to ${ALERTS_MAX_PER_DAY} texts a day.`);
  });

  it("every alert carries the HELP and STOP line the legal pages use", () => {
    for (const s of [copy.missedCallAlertText({ businessName: "A", caller: "x", time: "t" }), copy.ownerConfirmationText("A"), copy.OWNER_START_REPLY]) {
      expect(s).toContain(SMS_LINES.HELP_STOP);
    }
  });

  it("the version is the hash of the exact text", () => {
    expect(copy.versionOf(copy.ownerOptInEvidence())).toMatch(/^[0-9a-f]{64}$/);
    expect(copy.versionOf(copy.ownerOptInEvidence())).not.toBe(copy.versionOf(`${B5} `));
  });
});

describe("GROWTH_ALLOWANCE (approved Oct 24, 2026)", () => {
  it("is 1 number, 500 minutes, 200 texts, 20 owner alerts a day, 80% alert, no cap, no rollover", () => {
    expect(GROWTH_ALLOWANCE).toEqual({ trackingNumbers: 1, includedCallMinutes: 500, includedTexts: 200, ownerAlertsPerDay: 20, usageAlertAt: 0.8, hardCap: false, rollover: false });
  });

  it("alerts at 80% and bills the overage with no cap", () => {
    expect(usageAlertDue("texts", 159)).toBe(false);
    expect(usageAlertDue("texts", 160)).toBe(true);
    expect(usageAlertDue("callMinutes", 400)).toBe(true);
    expect(overage("texts", 150)).toBe(0);
    expect(overage("texts", 5000)).toBe(4800);
  });
});

describe("GROWTH_SMS_ALERTS_LIVE", () => {
  it("is false, and no env file sets it", () => {
    expect(GROWTH_SMS_ALERTS_LIVE).toBe(false);
    expect(readFileSync(join(process.cwd(), ".env.example"), "utf8")).not.toMatch(/GROWTH_SMS_ALERTS_LIVE/);
  });
});

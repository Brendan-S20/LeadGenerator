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
const TERMS_MD = readFileSync(join(process.cwd(), "docs/legal/terms.md"), "utf8");
const PRIVACY_MD = readFileSync(join(process.cwd(), "docs/legal/privacy.md"), "utf8");

describe("growth SMS copy", () => {
  it("has no em dashes or filler, and is marked pending compliance", () => {
    const strings = Object.values(copy).filter((v): v is string => typeof v === "string");
    const built = [
      copy.ownerOptInStatement(LONG_NAME),
      copy.ownerConfirmationText(LONG_NAME),
      copy.missedCallAlertText({ businessName: LONG_NAME, caller: "(248) 555-0111", time: "10:00 AM" }),
    ];
    for (const s of [...strings, ...built]) expect(s).not.toMatch(TELLS);
    expect(copy.GROWTH_SMS_COPY_STATUS).toBe("draft_pending_compliance");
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

describe("the opt-in wording is the repository's pinned checkbox wording, exactly", () => {
  const statement = copy.ownerOptInStatement("Alpha Plumbing");

  it("is the SMS_LINES pinned for the #68 checkbox, in order, word for word", () => {
    expect(statement).toBe(
      [
        "Text alerts for Alpha Plumbing to the mobile number above.",
        copy.ALERTS_ABOUT,
        SMS_LINES.ALERTS_FREQUENCY,
        SMS_LINES.RATES,
        SMS_LINES.HELP_STOP,
        copy.NOT_REQUIRED,
      ].join(" "),
    );
    expect(SMS_LINES.ALERTS_FREQUENCY).toBe(`Up to ${ALERTS_MAX_PER_DAY} texts a day.`);
    expect(GROWTH_ALLOWANCE.ownerAlertsPerDay).toBe(ALERTS_MAX_PER_DAY);
  });

  it("every line after the first is word for word in the Terms' own 'Alerts to you' paragraph", () => {
    const alertsToYou = TERMS_MD.split("\n").find((l) => l.startsWith("**Alerts to you.**")) ?? "";
    for (const line of [copy.ALERTS_ABOUT, SMS_LINES.ALERTS_FREQUENCY, SMS_LINES.RATES, SMS_LINES.HELP_STOP, copy.NOT_REQUIRED]) {
      expect(alertsToYou, line).toContain(line);
    }
    // The privacy page names the same frequency, rates and keywords.
    for (const line of [SMS_LINES.ALERTS_FREQUENCY, SMS_LINES.RATES, SMS_LINES.HELP_STOP]) expect(PRIVACY_MD, line).toContain(line);
  });

  it("links the Terms and the Privacy policy, and the stored evidence carries both links", () => {
    expect(copy.TERMS_URL).toBe("https://customerready.app/terms");
    expect(copy.PRIVACY_URL).toBe("https://customerready.app/privacy");
    const evidence = copy.ownerOptInEvidence("Alpha Plumbing");
    expect(evidence).toBe(`${statement} Terms: https://customerready.app/terms Privacy policy: https://customerready.app/privacy`);
  });

  it("every alert carries the same HELP and STOP line", () => {
    for (const s of [copy.missedCallAlertText({ businessName: "A", caller: "x", time: "t" }), copy.ownerConfirmationText("A"), copy.OWNER_START_REPLY]) {
      expect(s).toContain(SMS_LINES.HELP_STOP);
    }
  });

  it("a changed opt-in is a new version", () => {
    expect(copy.versionOf(copy.ownerOptInEvidence("A"))).not.toBe(copy.versionOf(copy.ownerOptInEvidence("B")));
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

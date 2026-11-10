import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as copy from "./copy";
import { GROWTH_ALLOWANCE, overage, usageAlertDue } from "./allowance";
import { GROWTH_SMS_ALERTS_LIVE } from "./flag";
import { SMS_BODY_MAX } from "@/lib/providers/telephony";

const TELLS = /\u2014|seamless|robust|elevate|unlock|delve|not just/i;
const LONG_NAME = "Northern Michigan Heating and Cooling Company";

describe("growth SMS copy", () => {
  it("has no em dashes or filler, and is marked pending compliance", () => {
    const strings = Object.values(copy).filter((v): v is string => typeof v === "string");
    const built = [
      copy.ownerOptInStatement(LONG_NAME),
      copy.ownerConfirmationText(LONG_NAME),
      copy.missedCallAlertText({ businessName: LONG_NAME, caller: "(248) 555-0111", time: "10:00 AM" }),
      copy.instantReplyText({ businessName: LONG_NAME, businessPhone: "(616) 555-0100" }),
      copy.missedCallPrompt(LONG_NAME),
    ];
    for (const s of [...strings, ...built]) expect(s).not.toMatch(TELLS);
    expect(copy.GROWTH_SMS_COPY_STATUS).toBe("draft_pending_compliance");
  });

  it("the instant reply is the issue's words: business name first, the STOP line last", () => {
    expect(copy.instantReplyText({ businessName: "Alpha Plumbing", businessPhone: "(616) 555-0100" })).toBe(
      "Alpha Plumbing: Sorry we missed your call. Reply here with what you need, or call us at (616) 555-0100. Msg & data rates may apply. Reply STOP to opt out, HELP for help.",
    );
  });

  it("every text fits two segments with a long business name", () => {
    for (const s of [
      copy.ownerConfirmationText(LONG_NAME),
      copy.missedCallAlertText({ businessName: LONG_NAME, caller: "(248) 555-0111", time: "10:00 AM" }),
      copy.instantReplyText({ businessName: LONG_NAME, businessPhone: "(616) 555-0100" }),
      copy.OWNER_HELP_REPLY,
      copy.OWNER_STOP_REPLY,
      copy.OWNER_START_REPLY,
    ]) {
      expect(s.length).toBeLessThanOrEqual(SMS_BODY_MAX);
    }
  });

  it("the opt in says it is not required to buy, names the sender, the cap, rates, STOP and HELP", () => {
    const s = copy.ownerOptInStatement("Alpha");
    for (const part of ["CustomerReady", "Up to 20 alerts a day", "Msg & data rates may apply", "Reply STOP", "HELP", "not required to buy"]) expect(s).toContain(part);
  });

  it("a changed opt-in or prompt is a new version", () => {
    expect(copy.versionOf(copy.ownerOptInStatement("A"))).not.toBe(copy.versionOf(copy.ownerOptInStatement("B")));
    expect(copy.MISSED_CALL_PROMPT_VERSION).toMatch(/^[0-9a-f]{64}$/);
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

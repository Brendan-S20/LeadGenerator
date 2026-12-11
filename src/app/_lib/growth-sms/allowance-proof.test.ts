import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { memorySms } from "@/lib/providers/db/sms";
import { billingPeriod, periodUsage } from "@/app/_lib/sms/usage";
import { alertOnInboundText, alertOnMissedCall } from "./alerts";
import { GROWTH_ALLOWANCE } from "./allowance";
import { OWNER_MOBILE, optedIn, smsWorld } from "./testing";
import type { CallRow } from "@/lib/providers/db/call-tracking";

/**
 * Issue #68, criterion "Growth texts and call minutes count against the Growth
 * allowance (200 texts, 500 minutes) per #12. Owner alerts do not count against
 * it." Proof only, flags off in the real constants: the allowance meter reads the
 * customer text log (`sms` store, written by sendText and the inbound handler).
 * Owner alerts go out on CustomerReady's own campaign and are recorded in their
 * own alert log, so they never reach that meter.
 */

const SUB = { tier: "growth" as const, billingAnchorDay: 1, startedAt: "2026-11-01T00:00:00Z" };
const NOV = billingPeriod(SUB, new Date("2026-11-10T15:00:00Z"));
const caller = (n: number) => `+1248555${String(1000 + n).padStart(4, "0")}`;
const callRow = (n: number): CallRow => ({
  id: `c${n}`,
  slug: "alpha",
  trackingNumberId: "n1",
  providerCallSid: `CA${n.toString(16).padStart(32, "0")}`,
  source: "site",
  caller: caller(n),
  startedAt: "2026-11-10T15:00:00.000Z",
  durationSeconds: 0,
  dialStatus: "no-answer",
  answeredBy: null,
  status: "missed",
  recorded: false,
});

describe("owner alerts never count against the Growth allowance (#68)", () => {
  it("a full day of owner alerts, the opt-in confirmation and a text alert add nothing to the period's text count", async () => {
    const w = smsWorld();
    const customerLog = memorySms();
    await optedIn(w);
    for (let i = 0; i < GROWTH_ALLOWANCE.ownerAlertsPerDay; i++) await alertOnMissedCall(callRow(i), w.deps);
    await alertOnInboundText("alpha", { messageSid: `SM${"1".repeat(32)}`, from: caller(99) }, w.deps);
    expect(w.sender.sent.filter((m) => m.channel.kind === "platform").length).toBeGreaterThan(0);
    expect(w.sender.sent.every((m) => m.to === OWNER_MOBILE)).toBe(true);

    expect(await customerLog.messages("alpha")).toEqual([]);
    expect(periodUsage(NOV, await customerLog.messages("alpha"), []).texts).toBe(0);
  });

  it("the meter is not vacuous: a customer text in the same period does count", async () => {
    const customerLog = memorySms();
    await customerLog.recordMessage("alpha", { direction: "outbound", kind: "reply", counterpart: caller(1), businessNumber: "+16165550100", body: "hi", segments: 1, providerSid: `SM${"2".repeat(32)}`, at: new Date("2026-11-10T15:00:00Z") });
    expect(periodUsage(NOV, await customerLog.messages("alpha"), []).texts).toBe(1);
  });

  it("the alert code has no path into the customer text log or its meter", () => {
    const files = readdirSync(__dirname).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && f !== "testing.ts");
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const src = readFileSync(join(__dirname, f), "utf8");
      expect(src, f).not.toMatch(/recordMessage|sms\/usage|sms\/send|checkUsage|sendText/);
    }
  });
});

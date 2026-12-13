import { describe, expect, it } from "vitest";
import { callSid } from "@/app/_lib/call-tracking/testing";
import { SMS_READ_MAX, type SmsMessageRow } from "@/lib/providers/db/sms";
import { closedPeriod, closePeriodOverage, type PeriodCloseDeps } from "./period-close";
import { CUSTOMER, messageSid, smsWorld } from "./testing";
import { peakNumbers } from "./usage";

const SLUG = "kent-plumbing";
const SUB = { state: "active" as const, tier: "command" as const, billingAnchorDay: 1, startedAt: "2026-10-01T12:00:00Z" };
const NOW = new Date("2026-12-03T12:00:00Z");

async function world(over: Partial<PeriodCloseDeps> = {}) {
  const w = await smsWorld();
  let seq = 0;
  const text = async (at: string, segments: number) => {
    seq += 1;
    await w.sms.recordMessage(SLUG, { direction: "inbound", kind: "inbound", counterpart: CUSTOMER, businessNumber: w.number.e164, body: "x", segments, providerSid: messageSid(seq), at: new Date(at) });
  };
  const call = async (at: string, minutes: number) => {
    seq += 1;
    await w.calls.recordCallStart(w.number, { providerCallSid: callSid(seq), caller: CUSTOMER, at: new Date(at) });
    await w.calls.applyCallEvent(callSid(seq), { dialStatus: "completed", durationSeconds: minutes * 60 });
  };
  const deps: PeriodCloseDeps = { sms: w.sms, calls: w.calls, live: true, extraLocations: async () => [], now: () => NOW, ...over };
  return { w, text, call, deps };
}

const summary = async (deps: PeriodCloseDeps, sub: Parameters<typeof closePeriodOverage>[1] = SUB) => {
  const out = await closePeriodOverage(SLUG, sub, deps);
  return out.kind === "recorded" ? out.lines.map((l) => [l.periodKey, l.lineItem, l.units, l.amountCents]) : out.reason;
};

describe("closedPeriod", () => {
  it("is the period before the current one, and none in the first", () => {
    expect(closedPeriod(SUB, NOW)?.key).toBe("2026-11-01");
    expect(closedPeriod(SUB, new Date("2026-10-20T00:00:00Z"))).toBeNull();
    expect(closedPeriod({ billingAnchorDay: 31, startedAt: "2026-01-31T00:00:00Z" }, new Date("2026-03-05T00:00:00Z"))?.key).toBe("2026-01-31");
    expect(closedPeriod({ billingAnchorDay: 1, startedAt: null }, NOW)).toBeNull();
  });
});

describe("closePeriodOverage", () => {
  it("records only the closed period's overage, once", async () => {
    const x = await world();
    await x.text("2026-10-15T15:00:00Z", 5000);
    await x.text("2026-11-10T15:00:00Z", 1004);
    await x.text("2026-12-01T15:00:00Z", 700);
    await x.call("2026-11-12T15:00:00Z", 1502);
    const expected = [
      ["2026-11-01", "Text messaging", 4, 12],
      ["2026-11-01", "Call minutes", 2, 10],
    ];
    expect(await summary(x.deps)).toEqual(expected);
    expect(await summary(x.deps)).toEqual(expected);
    expect(await x.w.sms.ledger(SLUG)).toHaveLength(2);
  });

  it("adds an extra location's share to the pool before anything bills", async () => {
    const x = await world({ extraLocations: async () => [{ from: new Date("2026-11-16T00:00:00Z"), to: null }] });
    await x.text("2026-11-20T15:00:00Z", 1151);
    // Half of November: 1,000 + 150 included.
    expect(await summary(x.deps)).toEqual([["2026-11-01", "Text messaging", 1, 3]]);
  });

  it("records nothing when the extra locations cannot be read", async () => {
    const x = await world({
      extraLocations: async () => {
        throw new Error("down");
      },
    });
    await x.text("2026-11-10T15:00:00Z", 1200);
    expect(await summary(x.deps)).toBe("failed");
    expect(await x.w.sms.ledger(SLUG)).toHaveLength(0);
  });

  it("records nothing when the capped read does not reach the period's start", async () => {
    const x = await world();
    const row = { segments: 1, at: "2026-11-10T00:00:00.000Z" } as SmsMessageRow;
    const sms = { ...x.w.sms, messages: async () => Array.from({ length: SMS_READ_MAX }, () => row) };
    expect(await summary({ ...x.deps, sms })).toBe("too_many_rows");
    expect(await x.w.sms.ledger(SLUG)).toHaveLength(0);
  });

  it("touches no store while texting is off or the plan has none", async () => {
    const refuse = async (): Promise<never> => {
      throw new Error("read");
    };
    const x = await world({ extraLocations: refuse });
    const deps = { ...x.deps, sms: { ...x.w.sms, messages: refuse } };
    expect(await summary({ ...deps, live: false })).toBe("plan");
    expect(await closePeriodOverage(SLUG, { ...SUB, tier: "foundation" }, deps)).toEqual({ kind: "skipped", reason: "plan" });
  });
});

describe("tracking numbers over the period (#12)", () => {
  const GROWTH = { ...SUB, tier: "growth" as const };
  const held = (provisionedAt: string, releasedAt: string | null = null) => ({ provisionedAt, releasedAt });
  const November = closedPeriod(SUB, NOW)!;

  /** The world's site number (from Nov 1) plus a GBP one bought at `from`. */
  async function second(from: string, to: string | null) {
    const x = await world();
    const n = await x.w.calls.saveNumber(SLUG, { source: "gbp", e164: "+16165550177", providerSid: `PN${"2".repeat(32)}`, providerAccount: x.w.number.providerAccount, forwardTo: x.w.number.forwardTo, at: new Date(from) });
    if (to) await x.w.calls.releaseNumber(SLUG, n.id, new Date(to));
    return x;
  }

  it("bills a number released before the close", async () => {
    const x = await second("2026-11-05T00:00:00Z", "2026-11-20T00:00:00Z");
    expect(await summary(x.deps, GROWTH)).toEqual([["2026-11-01", "Extra phone number", 1, 300]]);
  });

  it("leaves out a number released before the period or bought after it", async () => {
    const before = await second("2026-10-05T00:00:00Z", "2026-11-01T00:00:00Z");
    expect(await summary(before.deps, GROWTH)).toEqual([]);
    const after = await second("2026-12-01T00:00:00Z", null);
    expect(await summary(after.deps, GROWTH)).toEqual([]);
  });

  it("counts numbers held at the same time, so a swap is one", () => {
    const swap = [held("2026-10-01T00:00:00Z", "2026-11-10T00:00:00Z"), held("2026-11-10T00:00:00Z")];
    expect(peakNumbers(November, swap)).toBe(1);
    expect(peakNumbers(November, [...swap, held("2026-11-09T00:00:00Z", "2026-11-11T00:00:00Z")])).toBe(2);
    expect(peakNumbers(November, [held("2026-11-10T00:00:00Z", "2026-11-10T00:00:00Z")])).toBe(0);
  });

  it("includes a removed extra location's number for the period it was on", async () => {
    const x = await world({ extraLocations: async () => [{ from: new Date("2026-10-01T00:00:00Z"), to: new Date("2026-11-15T00:00:00Z") }] });
    const four = [held("2026-10-01T00:00:00Z"), held("2026-10-01T00:00:00Z"), held("2026-10-01T00:00:00Z"), held("2026-10-01T00:00:00Z", "2026-11-15T00:00:00Z")];
    const calls = { calls: x.w.calls.calls, allNumbers: async () => four.map((n) => ({ ...x.w.number, ...n })) };
    expect(await summary({ ...x.deps, calls })).toEqual([]);
  });
});

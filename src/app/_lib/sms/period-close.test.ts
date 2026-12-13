import { describe, expect, it } from "vitest";
import { callSid } from "@/app/_lib/call-tracking/testing";
import type { TierId } from "@/lib/providers/billing";
import { SMS_READ_MAX, type SmsMessageRow } from "@/lib/providers/db/sms";
import { closeCancelledOverage, closedPeriod, closePeriodOverage, type PeriodCloseDeps } from "./period-close";
import { CUSTOMER, messageSid, smsWorld } from "./testing";
import { planSegments } from "./plan-periods";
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
  const deps: PeriodCloseDeps = { sms: w.sms, calls: w.calls, live: true, planChanges: async () => [{ at: SUB.startedAt, tier: "command" }], extraLocations: async () => [], now: () => NOW, ...over };
  return { w, text, call, deps };
}

const held = (tier: TierId) => async () => [{ at: SUB.startedAt, tier }];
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

  it("touches no store while texting is off or no plan is running", async () => {
    const refuse = async (): Promise<never> => {
      throw new Error("read");
    };
    const x = await world({ extraLocations: refuse });
    const deps = { ...x.deps, sms: { ...x.w.sms, messages: refuse } };
    expect(await summary({ ...deps, live: false })).toBe("plan");
    expect(await closePeriodOverage(SLUG, { ...SUB, state: "canceled" }, deps)).toEqual({ kind: "skipped", reason: "plan" });
    expect(await closePeriodOverage(SLUG, SUB, { ...deps, planChanges: held("foundation") })).toEqual({ kind: "skipped", reason: "plan" });
  });
});

describe("tracking numbers over the period (#12)", () => {
  const GROWTH = { planChanges: held("growth") };
  const number = (provisionedAt: string, releasedAt: string | null = null) => ({ provisionedAt, releasedAt });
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
    expect(await summary({ ...x.deps, ...GROWTH })).toEqual([["2026-11-01", "Extra phone number", 1, 300]]);
  });

  it("leaves out a number released before the period or bought after it", async () => {
    const before = await second("2026-10-05T00:00:00Z", "2026-11-01T00:00:00Z");
    expect(await summary({ ...before.deps, ...GROWTH })).toEqual([]);
    const after = await second("2026-12-01T00:00:00Z", null);
    expect(await summary({ ...after.deps, ...GROWTH })).toEqual([]);
  });

  it("counts numbers held at the same time, so a swap is one", () => {
    const swap = [number("2026-10-01T00:00:00Z", "2026-11-10T00:00:00Z"), number("2026-11-10T00:00:00Z")];
    expect(peakNumbers(November, swap)).toBe(1);
    expect(peakNumbers(November, [...swap, number("2026-11-09T00:00:00Z", "2026-11-11T00:00:00Z")])).toBe(2);
    expect(peakNumbers(November, [number("2026-11-10T00:00:00Z", "2026-11-10T00:00:00Z")])).toBe(0);
  });

  it("includes a removed extra location's number for the period it was on", async () => {
    const x = await world({ extraLocations: async () => [{ from: new Date("2026-10-01T00:00:00Z"), to: new Date("2026-11-15T00:00:00Z") }] });
    const four = [number("2026-10-01T00:00:00Z"), number("2026-10-01T00:00:00Z"), number("2026-10-01T00:00:00Z"), number("2026-10-01T00:00:00Z", "2026-11-15T00:00:00Z")];
    const calls = { calls: x.w.calls.calls, allNumbers: async () => four.map((n) => ({ ...x.w.number, ...n })) };
    expect(await summary({ ...x.deps, calls })).toEqual([]);
  });
});

describe("a plan change inside the period (#62)", () => {
  // November has 30 days: Command for the first half, Growth from the 16th.
  const down = async () => [
    { at: SUB.startedAt, tier: "command" as const },
    { at: "2026-11-16T00:00:00Z", tier: "growth" as const },
  ];

  it("pools each part's plan by its share of the period", async () => {
    const x = await world({ planChanges: down });
    await x.text("2026-11-20T15:00:00Z", 601);
    await x.call("2026-11-05T15:00:00Z", 1001);
    // 500 + 100 texts, 750 + 250 minutes.
    expect(await summary(x.deps)).toEqual([
      ["2026-11-01", "Text messaging", 1, 3],
      ["2026-11-01", "Call minutes", 1, 5],
    ]);
  });

  it("never gives the higher plan for the whole period after an upgrade", async () => {
    const x = await world({
      planChanges: async () => [
        { at: SUB.startedAt, tier: "growth" },
        { at: "2026-11-16T00:00:00Z", tier: "command" },
      ],
    });
    await x.text("2026-11-20T15:00:00Z", 1000);
    expect(await summary(x.deps)).toEqual([["2026-11-01", "Text messaging", 400, 1200]]);
  });

  it.each([
    ["2026-11-16T00:00:00Z", []],
    ["2026-11-17T00:00:00Z", [["2026-11-01", "Extra phone number", 1, 300]]],
  ])("counts a number against the plan held while it was held (released %s)", async (releasedAt, lines) => {
    const x = await world({ planChanges: down });
    const n = await x.w.calls.saveNumber(SLUG, { source: "gbp", e164: "+16165550177", providerSid: `PN${"2".repeat(32)}`, providerAccount: x.w.number.providerAccount, forwardTo: x.w.number.forwardTo, at: new Date("2026-11-01T00:00:00Z") });
    await x.w.calls.releaseNumber(SLUG, n.id, new Date(releasedAt));
    expect(await summary(x.deps)).toEqual(lines);
  });

  it("records nothing without a plan on record for the period's start", async () => {
    const x = await world({ planChanges: async () => [{ at: "2026-11-16T00:00:00Z", tier: "growth" }] });
    await x.text("2026-11-20T15:00:00Z", 5000);
    expect(await summary(x.deps)).toBe("no_plan_history");
    expect(await x.w.sms.ledger(SLUG)).toHaveLength(0);
  });

  it("covers the first period from a checkout later in its first day", () => {
    const period = { key: "2026-10-01", startAt: new Date("2026-10-01T00:00:00Z"), endAt: new Date("2026-11-01T00:00:00Z") };
    expect(planSegments([{ at: SUB.startedAt, tier: "command" }], period, new Date(SUB.startedAt))).toEqual([{ tier: "command", from: period.startAt, to: period.endAt }]);
  });
});

describe("a cancelled tenant's last period (#62)", () => {
  const canceled = (canceledAt: string) => ({ ...SUB, state: "canceled" as const, canceledAt });
  const all = async (deps: PeriodCloseDeps, canceledAt: string) =>
    (await closeCancelledOverage(SLUG, canceled(canceledAt), deps)).flatMap((o) => (o.kind === "recorded" ? o.lines.map((l) => [l.periodKey, l.lineItem, l.units, l.amountCents]) : []));

  it("counts usage up to the cancel only, against the whole allowance, once", async () => {
    const x = await world();
    await x.text("2026-12-01T10:00:00Z", 1002);
    await x.text("2026-12-02T12:00:00Z", 500);
    const expected = [["2026-12-01", "Text messaging", 2, 6]];
    expect(await all(x.deps, "2026-12-02T00:00:00Z")).toEqual(expected);
    expect(await all(x.deps, "2026-12-02T00:00:00Z")).toEqual(expected);
    expect(await x.w.sms.ledger(SLUG)).toHaveLength(1);
  });

  it("closes the month before too when the cancel lands just inside the next one", async () => {
    const x = await world();
    await x.text("2026-11-10T15:00:00Z", 1001);
    expect(await all(x.deps, "2026-12-01T12:00:00Z")).toEqual([["2026-11-01", "Text messaging", 1, 3]]);
  });

  it("does nothing for a running plan or a cancel still ahead", async () => {
    const x = await world();
    expect(await closeCancelledOverage(SLUG, { ...SUB, canceledAt: null }, x.deps)).toEqual([{ kind: "skipped", reason: "plan" }]);
    expect(await closeCancelledOverage(SLUG, canceled("2026-12-20T00:00:00Z"), x.deps)).toEqual([{ kind: "skipped", reason: "no_closed_period" }]);
  });
});

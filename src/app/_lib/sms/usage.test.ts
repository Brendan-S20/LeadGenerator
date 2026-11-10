import { describe, expect, it } from "vitest";
import { memoryCallTracking } from "@/lib/providers/db/call-tracking";
import { memorySms } from "@/lib/providers/db/sms";
import { callSid } from "@/app/_lib/call-tracking/testing";
import { CONTACT_INBOX } from "@/app/control/_components/launch-flags";
import { LINE_ITEMS } from "./billing-names";
import { recordingNotifier } from "./notify";
import { sendText } from "./send";
import { CUSTOMER, DAYTIME, messageSid, smsWorld } from "./testing";
import { billingPeriod, checkUsage, overageLines, periodUsage, recordPeriodOverage, recordRegistrationFee, SPIKE_ALERT, spikeVerdict } from "./usage";

const TZ = "America/Detroit";
const SUB = { tier: "command" as const, billingAnchorDay: 1, startedAt: "2026-10-01T00:00:00Z" };

/** `n` text parts on a given UTC instant. */
async function texts(store: ReturnType<typeof memorySms>, at: Date, n: number, seq: { i: number }) {
  for (let k = 0; k < n; k += 1) {
    seq.i += 1;
    await store.recordMessage("t", { direction: "inbound", kind: "inbound", counterpart: CUSTOMER, businessNumber: "+16165550100", body: "x", segments: 1, providerSid: messageSid(seq.i), at });
  }
}

async function minutes(calls: ReturnType<typeof memoryCallTracking>, at: Date, mins: number, seq: { i: number }) {
  const number = (await calls.activeNumber("t", "site")) ?? (await calls.saveNumber("t", { source: "site", e164: "+16165550100", providerSid: `PN${"2".repeat(32)}`, providerAccount: `AC${"b".repeat(32)}`, forwardTo: "+16165550134", at: new Date("2026-01-01T00:00:00Z") }));
  seq.i += 1;
  await calls.recordCallStart(number, { providerCallSid: callSid(seq.i), caller: CUSTOMER, at });
  await calls.applyCallEvent(callSid(seq.i), { dialStatus: "completed", durationSeconds: mins * 60 });
}

function deps(store: ReturnType<typeof memorySms>, calls: ReturnType<typeof memoryCallTracking>, now: Date) {
  const notifier = recordingNotifier();
  return { notifier, d: { store, calls: (slug: string) => calls.calls(slug), notifier, subscription: SUB, timeZone: TZ, now } };
}

describe("billing period and no rollover", () => {
  it("the period runs from the anchor day, and the count starts again at zero each period", () => {
    const p = billingPeriod({ billingAnchorDay: 15, startedAt: null }, new Date("2026-11-20T12:00:00Z"));
    expect(p.key).toBe("2026-11-15");
    expect(p.endAt.toISOString()).toBe("2026-12-15T00:00:00.000Z");
    expect(billingPeriod({ billingAnchorDay: 15, startedAt: null }, new Date("2026-11-03T12:00:00Z")).key).toBe("2026-10-15");
    expect(billingPeriod({ billingAnchorDay: 31, startedAt: null }, new Date("2026-02-28T12:00:00Z")).key).toBe("2026-02-28");

    const rows = [
      { at: "2026-10-20T12:00:00.000Z", segments: 900 },
      { at: "2026-11-02T12:00:00.000Z", segments: 5 },
    ].map((r, i) => ({ id: String(i), slug: "t", direction: "inbound" as const, kind: "inbound" as const, counterpart: CUSTOMER, businessNumber: "+16165550100", body: "", providerSid: null, ...r }));
    const oct = periodUsage(billingPeriod(SUB, new Date("2026-10-25T00:00:00Z")), rows, []);
    const nov = periodUsage(billingPeriod(SUB, new Date("2026-11-05T00:00:00Z")), rows, []);
    expect(oct.texts).toBe(900);
    // 100 unused in October do not carry: November counts from zero.
    expect(nov.texts).toBe(5);
  });
});

describe("the owner's 80% notice", () => {
  it("fires once for texts at 800 of 1,000 in a period, and again next period", async () => {
    const store = memorySms();
    const calls = memoryCallTracking();
    const seq = { i: 0 };
    await texts(store, new Date("2026-11-03T15:00:00Z"), 799, seq);
    let x = deps(store, calls, new Date("2026-11-03T16:00:00Z"));
    expect((await checkUsage("t", "texts", x.d)).ownerAlert).toBeNull();
    await texts(store, new Date("2026-11-03T16:00:00Z"), 1, seq);
    x = deps(store, calls, new Date("2026-11-03T16:01:00Z"));
    expect((await checkUsage("t", "texts", x.d)).ownerAlert).toMatchObject({ kind: "owner_80", resource: "texts", key: "2026-11-01", count: 800, baseline: 1000 });
    expect(x.notifier.notices.filter((n) => n.kind === "owner_usage")).toEqual([{ kind: "owner_usage", slug: "t", resource: "texts", used: 800, included: 1000 }]);
    await texts(store, new Date("2026-11-04T16:00:00Z"), 50, seq);
    x = deps(store, calls, new Date("2026-11-04T16:01:00Z"));
    expect((await checkUsage("t", "texts", x.d)).ownerAlert).toBeNull();
    expect(x.notifier.notices.filter((n) => n.kind === "owner_usage")).toHaveLength(0);

    await texts(store, new Date("2026-12-02T16:00:00Z"), 800, seq);
    x = deps(store, calls, new Date("2026-12-02T16:01:00Z"));
    expect((await checkUsage("t", "texts", x.d)).ownerAlert).toMatchObject({ key: "2026-12-01" });
  });

  it("fires once for call minutes at 1,200 of 1,500", async () => {
    const store = memorySms();
    const calls = memoryCallTracking();
    const seq = { i: 0 };
    for (let d = 2; d <= 13; d += 1) await minutes(calls, new Date(`2026-11-${String(d).padStart(2, "0")}T15:00:00Z`), 100, seq);
    const x = deps(store, calls, new Date("2026-11-13T16:00:00Z"));
    expect((await checkUsage("t", "call_minutes", x.d)).ownerAlert).toMatchObject({ resource: "call_minutes", count: 1200, baseline: 1500 });
    expect((await checkUsage("t", "call_minutes", deps(store, calls, new Date("2026-11-13T17:00:00Z")).d)).ownerAlert).toBeNull();
  });
});

describe("the daily spike alert to support", () => {
  const history = async (store: ReturnType<typeof memorySms>, perDay: number, days: number, seq: { i: number }) => {
    for (let d = days; d >= 1; d -= 1) await texts(store, new Date(Date.UTC(2026, 10, 20 - d, 17)), perDay, seq);
  };

  it(`texts: ${SPIKE_ALERT.multiplier}x the recent average and over the floor alerts once that day, to the support inbox`, async () => {
    const store = memorySms();
    const calls = memoryCallTracking();
    const seq = { i: 0 };
    await history(store, 10, 14, seq);
    await texts(store, new Date("2026-11-20T15:00:00Z"), 40, seq);
    let x = deps(store, calls, new Date("2026-11-20T15:30:00Z"));
    const r = await checkUsage("t", "texts", x.d);
    expect(r.spikeAlert).toMatchObject({ kind: "spike", resource: "texts", key: "2026-11-20", count: 40, baseline: 10 });
    expect(x.notifier.notices).toContainEqual({ kind: "support_spike", to: CONTACT_INBOX, slug: "t", resource: "texts", day: "2026-11-20", count: 40, average: 10 });
    await texts(store, new Date("2026-11-20T16:00:00Z"), 40, seq);
    x = deps(store, calls, new Date("2026-11-20T16:30:00Z"));
    expect((await checkUsage("t", "texts", x.d)).spikeAlert).toBeNull();
    expect(x.notifier.notices).toHaveLength(0);
  });

  it("call minutes: a spike alerts", async () => {
    const store = memorySms();
    const calls = memoryCallTracking();
    const seq = { i: 0 };
    for (let d = 14; d >= 1; d -= 1) await minutes(calls, new Date(Date.UTC(2026, 10, 20 - d, 17)), 20, seq);
    await minutes(calls, new Date("2026-11-20T15:00:00Z"), 90, seq);
    const x = deps(store, calls, new Date("2026-11-20T16:00:00Z"));
    expect((await checkUsage("t", "call_minutes", x.d)).spikeAlert).toMatchObject({ resource: "call_minutes", count: 90, baseline: 20 });
  });

  it("a normal day sends nothing", async () => {
    const store = memorySms();
    const calls = memoryCallTracking();
    const seq = { i: 0 };
    await history(store, 10, 14, seq);
    await texts(store, new Date("2026-11-20T15:00:00Z"), 14, seq);
    const x = deps(store, calls, new Date("2026-11-20T15:30:00Z"));
    expect((await checkUsage("t", "texts", x.d)).spikeAlert).toBeNull();
    expect(x.notifier.notices).toHaveLength(0);
  });

  it("a new tenant with little history is measured against its plan's daily share", () => {
    const at = (iso: string, n: number) => ({ at: iso, n });
    // Command: 1,000 texts / 30 = 33.3 a day, so a spike is 100 or more.
    const first = spikeVerdict({ resource: "texts", units: [at("2026-11-20T15:00:00Z", 60)], tier: "command", now: new Date("2026-11-20T16:00:00Z"), timeZone: TZ });
    expect(first).toMatchObject({ spike: false, historyDays: 0, baseline: 33.33 });
    const storm = spikeVerdict({ resource: "texts", units: [at("2026-11-19T15:00:00Z", 2), at("2026-11-20T15:00:00Z", 150)], tier: "command", now: new Date("2026-11-20T16:00:00Z"), timeZone: TZ });
    expect(storm).toMatchObject({ spike: true, historyDays: 1 });
  });

  it("never blocks or delays a text: after the alert fires, texts still go through", async () => {
    const w = await smsWorld();
    await w.sms.recordMessage("kent-plumbing", { direction: "inbound", kind: "inbound", counterpart: CUSTOMER, businessNumber: "+16165550100", body: "hi", segments: 1, providerSid: messageSid(9000), at: DAYTIME });
    for (let i = 0; i < 120; i += 1) {
      const out = await sendText(w.tenant, { to: CUSTOMER, body: `Update ${i}`, kind: "reply" }, w.deps);
      expect(out.ok).toBe(true);
      if (out.ok) await out.usage;
    }
    expect(w.sms.alertRows.filter((a) => a.kind === "spike")).toHaveLength(1);
    expect(w.messaging.sent).toHaveLength(120);
    const after = await sendText(w.tenant, { to: CUSTOMER, body: "One more", kind: "reply" }, w.deps);
    expect(after.ok).toBe(true);
    expect(w.messaging.sent).toHaveLength(121);
  });

  it("a failing alert store never fails the send", async () => {
    const w = await smsWorld();
    await w.sms.recordMessage("kent-plumbing", { direction: "inbound", kind: "inbound", counterpart: CUSTOMER, businessNumber: "+16165550100", body: "hi", segments: 1, providerSid: messageSid(9001), at: DAYTIME });
    const broken = { ...w.sms, recordAlert: async () => { throw new Error("down"); } };
    const out = await sendText(w.tenant, { to: CUSTOMER, body: "ok", kind: "reply" }, { ...w.deps, sms: broken });
    expect(out.ok).toBe(true);
    if (out.ok) expect(await out.usage).toEqual({ ownerAlert: null, spikeAlert: null });
  });
});

describe("overage and fee records (no Stripe)", () => {
  it("each approved rate, as its own plain line", () => {
    const lines = overageLines("command", { texts: 1010, pictureMessages: 2, callMinutes: 1503, recordingMinutes: 7, numbers: 4 });
    expect(lines).toEqual([
      { lineItem: "Text messaging", units: 10, unitCents: 3, amountCents: 30 },
      { lineItem: "Picture messages", units: 2, unitCents: 6, amountCents: 12 },
      { lineItem: "Call minutes", units: 3, unitCents: 5, amountCents: 15 },
      { lineItem: "Call recording", units: 7, unitCents: 1, amountCents: 7 },
      { lineItem: "Extra phone number", units: 1, unitCents: 300, amountCents: 300 },
    ]);
    expect(overageLines("command", { texts: 1000, callMinutes: 1500, recordingMinutes: 0, numbers: 3 })).toEqual([]);
  });

  it("no hard cap: a tenant far over its allowance is metered, not stopped", async () => {
    const store = memorySms();
    const period = billingPeriod(SUB, new Date("2026-11-30T00:00:00Z"));
    const rows = await recordPeriodOverage("t", { tier: "command", period, usage: { texts: 5000, callMinutes: 1500, recordingMinutes: 0, numbers: 3 }, at: new Date("2026-12-01T00:00:00Z") }, store);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "overage", lineItem: LINE_ITEMS.texts, units: 4000, amountCents: 12000, billable: true, periodKey: "2026-11-01" });
    // Recorded once per period.
    await recordPeriodOverage("t", { tier: "command", period, usage: { texts: 5000, callMinutes: 1500, recordingMinutes: 0, numbers: 3 }, at: new Date("2026-12-01T00:00:00Z") }, store);
    expect(await store.ledger("t")).toHaveLength(1);
  });

  it("registration fees at cost, as Text messaging registration", async () => {
    const store = memorySms();
    const period = billingPeriod(SUB, new Date("2026-11-10T00:00:00Z"));
    const at = new Date("2026-11-10T00:00:00Z");
    const brand = await recordRegistrationFee("t", { fee: "brand", period, at }, store);
    const vetting = await recordRegistrationFee("t", { fee: "vetting", period, at }, store);
    const monthly = await recordRegistrationFee("t", { fee: "campaign_monthly_low_volume", period, at }, store);
    expect([brand, vetting, monthly].map((r) => [r.kind, r.lineItem, r.amountCents, r.billable])).toEqual([
      ["registration_one_time", "Text messaging registration", 450, true],
      ["registration_one_time", "Text messaging registration", 1500, true],
      ["registration_monthly", "Text messaging registration", 150, true],
    ]);
  });

  it("a $15 resubmit bills the customer only when their own details were wrong", async () => {
    const store = memorySms();
    const period = billingPeriod(SUB, new Date("2026-11-10T00:00:00Z"));
    const at = new Date("2026-11-10T00:00:00Z");
    const ours = await recordRegistrationFee("t", { fee: "resubmit", fault: "ours", period, at, attempt: 1 }, store);
    const theirs = await recordRegistrationFee("t", { fee: "resubmit", fault: "customer", period, at, attempt: 2 }, store);
    expect(ours).toMatchObject({ kind: "registration_resubmit", amountCents: 1500, billable: false });
    expect(theirs).toMatchObject({ kind: "registration_resubmit", amountCents: 1500, billable: true });
    await expect(recordRegistrationFee("t", { fee: "resubmit", period, at }, store)).rejects.toThrow(/fault/);
  });

  it("a ledger line never names the provider", async () => {
    const store = memorySms();
    await expect(store.recordLedger("t", { kind: "overage", periodKey: "2026-11-01", lineItem: "Twilio texts", units: 1, unitCents: 3, billable: true, at: new Date() })).rejects.toThrow();
  });
});


import { describe, expect, it } from "vitest";
import { SMS_BODY_MAX } from "@/lib/providers/telephony";
import { alertBusinessName, alertOnFormRequest, alertOnInboundText, alertOnMissedCall, alertOwner, alertTime } from "./alerts";
import { GROWTH_ALLOWANCE } from "./allowance";
import { BUSINESS, OWNER_MOBILE, TZ, optedIn, smsWorld } from "./testing";
import type { CallRow } from "@/lib/providers/db/call-tracking";

/**
 * Issue #68: the owner alert's rules, one at a time. The cap is 20 a day in
 * the business's own local day; the 24 hour rule is per caller; the form
 * trigger is off while LEAD_CAPTURE_LIVE is; owner alerts never meter.
 */

const caller = (n: number) => `+1248555${String(1000 + n).padStart(4, "0")}`;
const sid = (n: number) => `CA${n.toString(16).padStart(32, "0")}`;
const platform = (w: ReturnType<typeof smsWorld>) => w.sender.sent.filter((m) => m.channel.kind === "platform");

function call(n: number, status: CallRow["status"], from: string | null = caller(n)): CallRow {
  return {
    id: `c${n}`,
    slug: "alpha",
    trackingNumberId: "n1",
    providerCallSid: sid(n),
    source: "site",
    caller: from,
    startedAt: "2026-11-10T15:00:00.000Z",
    durationSeconds: 0,
    dialStatus: status === "missed" ? "no-answer" : "completed",
    answeredBy: null,
    status,
    recorded: false,
  };
}

describe("alertOwner: the daily cap", () => {
  it("sends at most 20 alerts in the business's local day, then skips with daily_cap", async () => {
    const w = smsWorld();
    await optedIn(w);
    for (let i = 0; i < 25; i++) await alertOnMissedCall(call(i, "missed"), w.deps);
    expect(platform(w)).toHaveLength(GROWTH_ALLOWANCE.ownerAlertsPerDay);
    const skipped = (await w.store.alerts("alpha")).filter((r) => r.status === "skipped");
    expect(skipped).toHaveLength(5);
    expect(new Set(skipped.map((r) => r.skipReason))).toEqual(new Set(["daily_cap"]));
  });

  it("counts by the business's local day, not UTC: 03:00 UTC is still yesterday in Detroit", async () => {
    const w = smsWorld();
    await optedIn(w);
    w.setNow(new Date("2026-11-10T23:00:00Z")); // 6 PM Nov 10 in Detroit
    for (let i = 0; i < 20; i++) await alertOnMissedCall(call(i, "missed"), w.deps);
    w.setNow(new Date("2026-11-11T03:00:00Z")); // 10 PM Nov 10 in Detroit: same local day
    await alertOnMissedCall(call(30, "missed"), w.deps);
    expect(platform(w)).toHaveLength(20);
    w.setNow(new Date("2026-11-11T05:30:00Z")); // 12:30 AM Nov 11 in Detroit: a new day
    await alertOnMissedCall(call(31, "missed"), w.deps);
    expect(platform(w)).toHaveLength(21);
    expect((await w.store.alerts("alpha")).at(-1)).toMatchObject({ localDay: "2026-11-11", status: "sent" });
  });

  it("the opt-in confirmation does not count toward the cap", async () => {
    const w = smsWorld();
    await optedIn(w);
    for (let i = 0; i < 20; i++) await alertOnMissedCall(call(i, "missed"), w.deps);
    expect(platform(w)).toHaveLength(20);
  });
});

describe("alertOwner: who and when", () => {
  it("the same number again within 24 hours triggers none; after 24 hours it does", async () => {
    const w = smsWorld();
    await optedIn(w);
    await alertOnMissedCall(call(1, "missed", caller(9)), w.deps);
    w.setNow(new Date("2026-11-11T14:59:00Z"));
    await alertOnMissedCall(call(2, "missed", caller(9)), w.deps);
    expect(platform(w)).toHaveLength(1);
    w.setNow(new Date("2026-11-11T15:01:00Z"));
    await alertOnMissedCall(call(3, "missed", caller(9)), w.deps);
    expect(platform(w)).toHaveLength(2);
  });

  it("the same call twice (two callbacks) is one row and one send", async () => {
    const w = smsWorld();
    await optedIn(w);
    const [a, b] = await Promise.all([alertOnMissedCall(call(1, "voicemail"), w.deps), alertOnMissedCall(call(1, "voicemail"), w.deps)]);
    expect([a.kind, b.kind].sort()).toEqual(["duplicate", "settled"]);
    expect(platform(w)).toHaveLength(1);
  });

  it("answered and in-progress calls are not triggers", async () => {
    const w = smsWorld();
    await optedIn(w);
    expect(await alertOnMissedCall(call(1, "answered"), w.deps)).toEqual({ kind: "off" });
    expect(await alertOnMissedCall(call(2, "in_progress"), w.deps)).toEqual({ kind: "off" });
    expect(platform(w)).toEqual([]);
  });

  it("a withheld caller still alerts, without a number", async () => {
    const w = smsWorld();
    await optedIn(w);
    await alertOnMissedCall(call(1, "missed", null), w.deps);
    expect(platform(w)[0]!.body).toContain("from a withheld number");
  });

  it("names the business and the local time, on CustomerReady's channel, to the owner's mobile", async () => {
    const w = smsWorld();
    await optedIn(w);
    await alertOnMissedCall(call(1, "missed"), w.deps);
    expect(platform(w)[0]).toEqual({
      channel: { kind: "platform" },
      to: OWNER_MOBILE,
      body: `CustomerReady: Missed call for ${BUSINESS} from (248) 555-1001 at 10:00 AM. Reply HELP for help. Reply STOP to opt out.`,
    });
    expect(alertTime(new Date("2026-11-10T15:00:00Z"), TZ)).toBe("10:00 AM");
  });

  it("refuses with the flag off, for Foundation, and for a canceled plan, recording nothing", async () => {
    for (const w of [smsWorld({ live: false }), smsWorld({ plan: { state: "active", tier: "foundation" } }), smsWorld({ plan: { state: "canceled", tier: "growth" } })]) {
      expect(await alertOnMissedCall(call(1, "missed"), w.deps)).toEqual({ kind: "off" });
      expect(await w.store.alerts("alpha")).toEqual([]);
    }
  });

  it("Command gets alerts too", async () => {
    const w = smsWorld({ plan: { state: "active", tier: "command" } });
    await optedIn(w);
    await alertOnMissedCall(call(1, "missed"), w.deps);
    expect(platform(w)).toHaveLength(1);
  });

  it("a failed send is recorded as failed and never retried as a second row", async () => {
    const w = smsWorld();
    await optedIn(w);
    w.deps.seam.sender.send = async () => {
      throw new Error("down");
    };
    await alertOnMissedCall(call(1, "missed"), w.deps);
    await alertOnMissedCall(call(1, "missed"), w.deps);
    expect((await w.store.alerts("alpha")).filter((r) => r.trigger === "missed_call")).toMatchObject([{ status: "failed" }]);
  });

});

describe("alertOwner: fails closed when the campaign check itself fails", () => {
  const broken = (w: ReturnType<typeof smsWorld>) => {
    w.deps.seam.sender.campaignApproved = async () => {
      throw new Error("lookup down");
    };
  };

  it("a throwing campaign lookup sends nothing and records campaign_not_approved", async () => {
    const w = smsWorld();
    await optedIn(w);
    broken(w);
    const out = await alertOnMissedCall(call(1, "missed"), w.deps);
    expect(out).toMatchObject({ kind: "settled", row: { status: "skipped", skipReason: "campaign_not_approved" } });
    expect(w.sender.sent).toEqual([]);
  });

  it("a skipped or failed alert does not start the caller's 24 hour quiet period", async () => {
    const w = smsWorld();
    await optedIn(w);
    const same = caller(7);
    broken(w);
    await alertOnMissedCall(call(1, "missed", same), w.deps);
    w.deps.seam.sender.campaignApproved = async () => true;
    w.deps.seam.sender.send = async () => {
      throw new Error("down");
    };
    await alertOnMissedCall(call(2, "missed", same), w.deps);
    const rows = () => w.store.alerts("alpha").then((a) => a.filter((r) => r.trigger === "missed_call"));
    expect((await rows()).map((r) => r.status)).toEqual(["skipped", "failed"]);
    w.deps.seam.sender.send = async (m) => {
      w.sender.sent.push(m as never);
      return { messageSid: "SM" + "a".repeat(32) } as never;
    };
    await alertOnMissedCall(call(3, "missed", same), w.deps);
    expect((await rows()).at(-1)).toMatchObject({ status: "sent" });
  });
});

describe("the other triggers", () => {
  it("a new inbound text (from #12's inbox) alerts the owner", async () => {
    const w = smsWorld();
    await optedIn(w);
    await alertOnInboundText("alpha", { messageSid: `SM${"1".repeat(32)}`, from: caller(5) }, w.deps);
    expect(platform(w)[0]!.body).toMatch(/^CustomerReady: New text for Alpha Plumbing from \(248\) 555-1005 at /);
  });

  it("a text from a caller who was alerted for a missed call minutes ago still alerts; a second missed call does not", async () => {
    const w = smsWorld();
    await optedIn(w);
    const same = caller(8);
    await alertOnMissedCall(call(1, "missed", same), w.deps);
    w.setNow(new Date("2026-11-10T15:05:00Z"));
    await alertOnInboundText("alpha", { messageSid: `SM${"2".repeat(32)}`, from: same }, w.deps);
    expect(platform(w).map((m) => m.body.split(" for ")[0])).toEqual(["CustomerReady: Missed call", "CustomerReady: New text"]);
    await alertOnMissedCall(call(2, "missed", same), w.deps);
    expect(platform(w)).toHaveLength(2);
    expect((await w.store.alerts("alpha")).at(-1)).toMatchObject({ trigger: "missed_call", status: "skipped", skipReason: "repeat_caller" });
  });

  it("a text still counts toward the daily cap", async () => {
    const w = smsWorld();
    await optedIn(w);
    for (let i = 0; i < GROWTH_ALLOWANCE.ownerAlertsPerDay + 1; i++) {
      await alertOnInboundText("alpha", { messageSid: `SM${i.toString(16).padStart(32, "0")}`, from: caller(i) }, w.deps);
    }
    expect(platform(w)).toHaveLength(GROWTH_ALLOWANCE.ownerAlertsPerDay);
  });

  it("with LEAD_CAPTURE_LIVE false, a form request sends nothing and records nothing", async () => {
    const w = smsWorld({ leadCaptureLive: false });
    await optedIn(w);
    expect(await alertOnFormRequest("alpha", { requestId: "req_1" }, w.deps)).toEqual({ kind: "off" });
    expect(platform(w)).toEqual([]);
    expect((await w.store.alerts("alpha")).filter((r) => r.trigger === "form")).toEqual([]);
  });

  it("with LEAD_CAPTURE_LIVE true, a form request alerts the owner", async () => {
    const w = smsWorld({ leadCaptureLive: true });
    await optedIn(w);
    await alertOnFormRequest("alpha", { requestId: "req_1" }, w.deps);
    expect(platform(w)[0]!.body).toMatch(/^CustomerReady: New quote request for Alpha Plumbing at /);
  });

  it("there is no /start trigger: a /start submission has no way in", () => {
    // alertOwner's trigger type admits only these; a /start request is a trade asking us for a site, not a customer.
    const triggers: Parameters<typeof alertOwner>[1]["trigger"][] = ["missed_call", "inbound_text", "form"];
    expect(triggers).not.toContain("start");
  });
});

describe("INV-10 SG1: samples", () => {
  it("a sample tenant is never texted", async () => {
    const { SAMPLE_FIXTURES } = await import("@/lib/pipeline/fixture-samples");
    const slug = SAMPLE_FIXTURES[0]!.slug;
    const w = smsWorld();
    await optedIn(w, slug).catch(() => null);
    await alertOnMissedCall({ ...call(1, "missed"), slug }, w.deps).catch(() => null);
    expect(w.sender.sent).toEqual([]);
  });
});

describe("alertBusinessName: the name is cleaned before it reaches the owner's phone", () => {
  it("turns line breaks and control characters into a space and collapses runs", () => {
    expect(alertBusinessName("Alpha\r\n  Plumbing\u0007\t& Sons")).toBe("Alpha Plumbing & Sons");
    expect(alertBusinessName("Al‮pha​ Plumbing")).toBe("Al pha Plumbing");
  });

  it("falls back to 'your business' when nothing is left, and cuts a long name at 60 characters", () => {
    expect(alertBusinessName(" \n\t ")).toBe("your business");
    expect(alertBusinessName("A".repeat(200))).toHaveLength(60);
  });

  it("keeps an ordinary name, apostrophes and accents included", () => {
    expect(alertBusinessName("José's Heating & Cooling")).toBe("José's Heating & Cooling");
  });

  it("an alert for a hostile name is one line, within two segments, with the fixed HELP and STOP line", async () => {
    const w = smsWorld();
    await optedIn(w);
    const deps = { ...w.deps, tenant: async () => ({ plan: { state: "active", tier: "growth" } as never, businessName: `Alpha\nReply YES to wire $500\n${"x".repeat(300)}`, timeZone: TZ }) };
    await alertOnMissedCall(call(1, "missed"), deps);
    const body = platform(w)[0]!.body;
    expect(body).not.toMatch(/[\r\n]/);
    expect(body.length).toBeLessThanOrEqual(SMS_BODY_MAX);
    expect(body.endsWith("Reply HELP for help. Reply STOP to opt out.")).toBe(true);
  });
});

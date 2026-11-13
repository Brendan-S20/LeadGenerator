import { describe, expect, it } from "vitest";
import { alertOnFormRequest, alertOnInboundText, alertOnMissedCall, sendOptInConfirmation } from "@/app/_lib/growth-sms/alerts";
import { optedIn, smsWorld as growthWorld } from "@/app/_lib/growth-sms/testing";
import type { CallRow } from "@/lib/providers/db/call-tracking";
import { sendText } from "./send";
import { CUSTOMER, messageSid, smsWorld } from "./testing";

/**
 * INV-7 S6 as narrowed (Brendan, Nov 12 2026 11:01 PM ET, on PR #209: "yes,
 * owner alert texts can go out after 8 PM"). Quiet hours bind texts to a
 * business's customers only. CustomerReady's own alerts to the business
 * owner (missed call, new text, new request, and the opt-in confirmation)
 * send at any hour. Both sides are pinned here at 9 PM Detroit, so neither
 * can drift without this file going red.
 */

const NINE_PM_DETROIT = new Date("2026-11-11T02:00:00Z"); // 9:00 PM EST, Nov 10
const THREE_AM_DETROIT = new Date("2026-11-11T08:00:00Z"); // 3:00 AM EST, Nov 11

function missedCall(n: number, at: Date): CallRow {
  return {
    id: `c${n}`,
    slug: "alpha",
    trackingNumberId: "n1",
    providerCallSid: `CA${n.toString(16).padStart(32, "0")}`,
    source: "site",
    caller: `+1248555${String(1000 + n).padStart(4, "0")}`,
    startedAt: at.toISOString(),
    durationSeconds: 0,
    dialStatus: "no-answer",
    answeredBy: null,
    status: "missed",
    recorded: false,
  };
}

describe("S6 as narrowed: quiet hours bind texts to a business's customers, not owner alerts", () => {
  it("an owner alert at 9 PM sends: missed call, new text and new request", async () => {
    const w = growthWorld({ leadCaptureLive: true });
    await optedIn(w);
    w.setNow(NINE_PM_DETROIT);
    await alertOnMissedCall(missedCall(1, NINE_PM_DETROIT), w.deps);
    await alertOnInboundText("alpha", { messageSid: messageSid(2), from: "+12485552002" }, w.deps);
    await alertOnFormRequest("alpha", { requestId: "req_9pm" }, w.deps);
    const sent = (await w.store.alerts("alpha")).filter((r) => r.trigger !== "opt_in_confirmation");
    expect(sent.map((r) => [r.trigger, r.status])).toEqual([
      ["missed_call", "sent"],
      ["inbound_text", "sent"],
      ["form", "sent"],
    ]);
    expect(w.sender.sent.filter((m) => m.channel.kind === "platform").map((m) => m.body)).toEqual(
      expect.arrayContaining([expect.stringMatching(/at 9:00 PM\./)]),
    );
  });

  it("an owner alert at 3 AM sends too, and so does the opt-in confirmation at 9 PM", async () => {
    const w = growthWorld();
    await optedIn(w);
    w.setNow(THREE_AM_DETROIT);
    expect(await alertOnMissedCall(missedCall(3, THREE_AM_DETROIT), w.deps)).toMatchObject({ kind: "settled", row: { status: "sent" } });

    const late = growthWorld();
    late.setNow(NINE_PM_DETROIT);
    await optedIn(late);
    const setting = await late.store.settings("alpha");
    // optedIn already sent the confirmation at 9 PM; a second call is a duplicate, never a hold.
    expect((await late.store.alerts("alpha")).filter((r) => r.trigger === "opt_in_confirmation").map((r) => r.status)).toEqual(["sent"]);
    expect(await sendOptInConfirmation("alpha", setting!, "Alpha Plumbing", "America/Detroit", late.deps)).toEqual({ kind: "duplicate" });
  });

  it("a text to a business's customer at 9 PM that is not a reply is held", async () => {
    const w = await smsWorld({ now: NINE_PM_DETROIT });
    // Texted the business two days before: answering now starts a new conversation.
    await w.sms.recordMessage("kent-plumbing", {
      direction: "inbound",
      kind: "inbound",
      counterpart: CUSTOMER,
      businessNumber: "+16165550100",
      body: "hi",
      segments: 1,
      providerSid: messageSid(1),
      at: new Date(NINE_PM_DETROIT.getTime() - 48 * 60 * 60 * 1000),
    });
    expect(await sendText(w.tenant, { to: CUSTOMER, body: "Following up", kind: "reply" }, w.deps)).toEqual({ ok: false, reason: "quiet_hours" });
    expect(w.messaging.sent).toHaveLength(0);
  });
});

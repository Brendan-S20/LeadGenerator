import { describe, expect, it, vi } from "vitest";
import { alertOnMissedCall } from "./alerts";
import { missedCallAlertText } from "./copy";
import { twilioGrowthSmsSeam } from "./seam";
import { BUSINESS, OWNER_MOBILE, optedIn, smsWorld } from "./testing";
import type { CallRow } from "@/lib/providers/db/call-tracking";

/**
 * Issue #68: the real CustomerReady-campaign sender (#546) composed with the
 * alert engine, over a mocked fetch. No network, no Twilio call, no text. All
 * ids are made-up test values. Proves the whole path fails closed: the campaign
 * lookup is read first, and a send happens only on VERIFIED.
 */
const ACCT = "AC" + "a".repeat(32);
const MG = "MG" + "b".repeat(32);
const CM = "CM" + "c".repeat(8);
const SM = "SM" + "d".repeat(32);
const ENV = { TWILIO_ACCOUNT_SID: ACCT, TWILIO_AUTH_TOKEN: "t".repeat(32), TWILIO_CR_MESSAGING_SERVICE_SID: MG, TWILIO_CR_CAMPAIGN_ID: CM };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const verified = { compliance: [{ campaign_id: CM, campaign_status: "VERIFIED" }] };

const missed: CallRow = {
  id: "c1",
  slug: "alpha",
  trackingNumberId: "n1",
  providerCallSid: "CA" + "1".padStart(32, "0"),
  source: "site",
  caller: "+12485551001",
  startedAt: "2026-11-10T15:00:00.000Z",
  durationSeconds: 0,
  dialStatus: "no-answer",
  answeredBy: null,
  status: "missed",
  recorded: false,
};

/** An opted-in world whose sender is the real one over `route`. */
async function world(route: (url: string, init?: RequestInit) => Response, env: Record<string, string | undefined> = ENV) {
  const w = smsWorld();
  await optedIn(w); // opt-in text goes through the fake sender, then is cleared
  const fetch = vi.fn(async (u: string, i?: RequestInit) => route(u, i));
  const deps = { ...w.deps, seam: twilioGrowthSmsSeam({ env, fetch }) };
  return { w, fetch, deps };
}
const isGet = (url: string) => url.includes("/Compliance/Usa2p");

describe("owner alert through the real campaign sender (mocked fetch)", () => {
  it("VERIFIED campaign: one read, then exactly one Messages POST to the owner's mobile, no From, row sent", async () => {
    const { w, fetch, deps } = await world((url) => (isGet(url) ? json(verified) : json({ sid: SM }, 201)));
    const out = await alertOnMissedCall(missed, deps);
    expect(out).toMatchObject({ kind: "settled", row: { status: "sent", providerMessageSid: SM } });
    expect(fetch).toHaveBeenCalledTimes(2);
    const [get, post] = fetch.mock.calls;
    expect(get![1]?.method).toBe("GET");
    expect(post![1]?.method).toBe("POST");
    const form = new URLSearchParams(String(post![1]?.body));
    expect(form.get("To")).toBe(OWNER_MOBILE);
    expect(form.get("MessagingServiceSid")).toBe(MG);
    expect(form.has("From")).toBe(false);
    expect(form.get("Body")).toBe(missedCallAlertText({ businessName: BUSINESS, caller: "(248) 555-1001", time: "10:00 AM" }));
    expect(w.sender.sent).toHaveLength(0); // the fake sender was not used
  });

  it("campaign not VERIFIED, or lookup fails: no POST, row skipped campaign_not_approved", async () => {
    for (const route of [
      (url: string) => (isGet(url) ? json({ compliance: [{ campaign_id: CM, campaign_status: "IN_PROGRESS" }] }) : json({ sid: SM }, 201)),
      (url: string) => (isGet(url) ? json({}, 503) : json({ sid: SM }, 201)),
      (url: string) => (isGet(url) ? json({ compliance: [] }) : json({ sid: SM }, 201)),
    ]) {
      const { fetch, deps } = await world(route);
      const out = await alertOnMissedCall(missed, deps);
      expect(out).toMatchObject({ kind: "settled", row: { status: "skipped", skipReason: "campaign_not_approved" } });
      expect(fetch.mock.calls.every(([, i]) => i?.method === "GET")).toBe(true);
    }
  });

  it("missing campaign env: skipped with no fetch at all", async () => {
    const { fetch, deps } = await world(() => json(verified), { ...ENV, TWILIO_CR_CAMPAIGN_ID: undefined });
    expect(await alertOnMissedCall(missed, deps)).toMatchObject({ kind: "settled", row: { status: "skipped", skipReason: "campaign_not_approved" } });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("Twilio refuses the send: row failed, one POST, never retried", async () => {
    const { fetch, deps } = await world((url) => (isGet(url) ? json(verified) : json({ code: 21610 }, 400)));
    expect(await alertOnMissedCall(missed, deps)).toMatchObject({ kind: "settled", row: { status: "failed" } });
    expect(fetch.mock.calls.filter(([, i]) => i?.method === "POST")).toHaveLength(1);
  });

  it("a redelivered callback for the same call is a duplicate, no further fetch", async () => {
    const { fetch, deps } = await world((url) => (isGet(url) ? json(verified) : json({ sid: SM }, 201)));
    await alertOnMissedCall(missed, deps);
    const calls = fetch.mock.calls.length;
    expect(await alertOnMissedCall(missed, deps)).toEqual({ kind: "duplicate" });
    expect(fetch).toHaveBeenCalledTimes(calls);
  });

  it("flag off: nothing is read or sent even with a working sender", async () => {
    const { fetch, deps } = await world((url) => (isGet(url) ? json(verified) : json({ sid: SM }, 201)));
    expect(await alertOnMissedCall(missed, { ...deps, live: false })).toEqual({ kind: "off" });
    expect(fetch).not.toHaveBeenCalled();
  });
});

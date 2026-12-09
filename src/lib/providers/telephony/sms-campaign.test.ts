import { describe, expect, it, vi } from "vitest";
import { twilioCampaignSmsSender } from "./sms-campaign";

/** Issue #68: the real sender, mocked fetch only. All ids below are made-up test values. */
const ACCT = "AC" + "a".repeat(32);
const MG = "MG" + "b".repeat(32);
const CM = "CM" + "c".repeat(8);
const SM = "SM" + "d".repeat(32);
const ENV = { TWILIO_ACCOUNT_SID: ACCT, TWILIO_AUTH_TOKEN: "t".repeat(32), TWILIO_CR_MESSAGING_SERVICE_SID: MG, TWILIO_CR_CAMPAIGN_ID: CM };
const REQ = { channel: { kind: "platform" as const }, to: "+16165550177" as const, body: "New call for Acme" };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const mk = (resp: () => Response | Promise<Response>, env: Record<string, string | undefined> = ENV) => {
  const fetch = vi.fn(async (_u: string, _i?: RequestInit) => resp());
  return { fetch, sender: twilioCampaignSmsSender({ env, fetch }) };
};

describe("send", () => {
  it("posts one Messages request on the parent account with MessagingServiceSid and no From, returns the SM sid", async () => {
    const { fetch, sender } = mk(() => json({ sid: SM }, 201));
    expect(await sender.send(REQ)).toEqual({ messageSid: SM });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(`https://api.twilio.com/2010-04-01/Accounts/${ACCT}/Messages.json`);
    expect(init?.method).toBe("POST");
    const form = new URLSearchParams(String(init?.body));
    expect(Object.fromEntries(form)).toEqual({ MessagingServiceSid: MG, To: "+16165550177", Body: "New call for Acme" });
    expect(form.has("From")).toBe(false);
  });

  it("refuses an invalid request before any fetch", async () => {
    const { fetch, sender } = mk(() => json({ sid: SM }));
    await expect(sender.send({ ...REQ, to: "+1555" as never })).rejects.toMatchObject({ kind: "invalid_request" });
    await expect(sender.send({ ...REQ, body: " " })).rejects.toMatchObject({ kind: "invalid_request" });
    await expect(sender.send({ ...REQ, channel: { kind: "client" } as never })).rejects.toMatchObject({ kind: "invalid_request" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("refuses missing or malformed env before any fetch", async () => {
    for (const env of [{ ...ENV, TWILIO_CR_MESSAGING_SERVICE_SID: undefined }, { ...ENV, TWILIO_CR_MESSAGING_SERVICE_SID: "nope" }, { ...ENV, TWILIO_AUTH_TOKEN: undefined }]) {
      const { fetch, sender } = mk(() => json({ sid: SM }), env);
      await expect(sender.send(REQ)).rejects.toMatchObject({ kind: "no_credentials" });
      expect(fetch).not.toHaveBeenCalled();
    }
  });

  it("maps 4xx to refused (with Twilio's code), 5xx and network errors to upstream, a bad 2xx to malformed_response; never retries", async () => {
    const a = mk(() => json({ code: 21610 }, 400));
    await expect(a.sender.send(REQ)).rejects.toMatchObject({ kind: "refused", twilioCode: 21610 });
    const b = mk(() => json({}, 503));
    await expect(b.sender.send(REQ)).rejects.toMatchObject({ kind: "upstream" });
    const c = mk(() => {
      throw new Error("boom");
    });
    await expect(c.sender.send(REQ)).rejects.toMatchObject({ kind: "upstream" });
    const d = mk(() => json({ sid: "XX123" }));
    await expect(d.sender.send(REQ)).rejects.toMatchObject({ kind: "malformed_response" });
    for (const m of [a, b, c, d]) expect(m.fetch).toHaveBeenCalledTimes(1);
  });

  it("errors carry no credential, number or body", async () => {
    const { sender } = mk(() => json({ code: 21211, message: "bad +16165550177" }, 400));
    const err = await sender.send(REQ).catch((e: Error) => e);
    expect(String(err)).not.toMatch(/6165550177|Acme|tttt/);
  });
});

describe("campaignApproved fails closed", () => {
  const verified = { compliance: [{ campaign_id: "CMother", campaign_status: "FAILED" }, { campaign_id: CM, campaign_status: "VERIFIED" }] };

  it("is true only when the configured campaign reads VERIFIED, via one read-only GET", async () => {
    const { fetch, sender } = mk(() => json(verified));
    expect(await sender.campaignApproved({ kind: "platform" })).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(`https://messaging.twilio.com/v1/Services/${MG}/Compliance/Usa2p`);
    expect(init?.method).toBe("GET");
    expect(init?.body).toBeUndefined();
  });

  it("is false for other statuses, no matching campaign, bad shapes", async () => {
    for (const body of [
      { compliance: [{ campaign_id: CM, campaign_status: "IN_PROGRESS" }] },
      { compliance: [{ campaign_id: CM, campaign_status: "FAILED" }] },
      { compliance: [{ campaign_id: "CMother", campaign_status: "VERIFIED" }] },
      { compliance: [] },
      { compliance: "VERIFIED" },
      {},
      null,
    ]) {
      expect(await mk(() => json(body)).sender.campaignApproved({ kind: "platform" })).toBe(false);
    }
  });

  it("is false on HTTP errors and network errors, and never throws", async () => {
    expect(await mk(() => json({}, 401)).sender.campaignApproved({ kind: "platform" })).toBe(false);
    expect(await mk(() => json({}, 500)).sender.campaignApproved({ kind: "platform" })).toBe(false);
    expect(
      await mk(() => {
        throw new Error("boom");
      }).sender.campaignApproved({ kind: "platform" }),
    ).toBe(false);
  });

  it("is false with missing env or a non-platform channel, without any fetch", async () => {
    for (const env of [{}, { ...ENV, TWILIO_CR_CAMPAIGN_ID: undefined }, { ...ENV, TWILIO_CR_MESSAGING_SERVICE_SID: undefined }, { ...ENV, TWILIO_AUTH_TOKEN: undefined }]) {
      const { fetch, sender } = mk(() => json(verified), env);
      expect(await sender.campaignApproved({ kind: "platform" })).toBe(false);
      expect(fetch).not.toHaveBeenCalled();
    }
    const { fetch, sender } = mk(() => json(verified));
    expect(await sender.campaignApproved({ kind: "client" } as never)).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });
});

import { describe, expect, it, vi } from "vitest";
import { twilioTelephony, TWILIO_API_BASE } from "./twilio";
import { TelephonyError } from "./types";

/**
 * The Twilio adapter against a mock `fetch`. Nothing here reaches Twilio:
 * every test passes its own fetch, and the disabled and no-credential cases
 * prove no request is made at all.
 */

const SID = "AC" + "a".repeat(32);
const SUB = "AC" + "b".repeat(32);
const TOKEN = "secret-token-do-not-log-0001";
const env = { TWILIO_ACCOUNT_SID: SID, TWILIO_AUTH_TOKEN: TOKEN };

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("twilioTelephony", () => {
  it("refuses with disabled before reading a credential or making a request while CALL_TRACKING_LIVE is false", async () => {
    const fetch = vi.fn();
    const t = twilioTelephony({ live: false, env, fetch });
    await expect(t.searchLocalNumbers({ areaCode: "616" })).rejects.toMatchObject({ kind: "disabled" });
    await expect(t.purchaseNumber({ e164: "+16165550100", voiceUrl: "https://c.test/v", friendlyName: "ct" })).rejects.toMatchObject({ kind: "disabled" });
    await expect(t.releasePurchased({ sid: "PN" + "c".repeat(32), account: SID })).rejects.toMatchObject({ kind: "disabled" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("refuses with no_credentials when the environment has none", async () => {
    const fetch = vi.fn();
    const t = twilioTelephony({ live: true, env: {}, fetch });
    await expect(t.searchLocalNumbers({ areaCode: "616" })).rejects.toMatchObject({ kind: "no_credentials" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("searches local voice numbers in the area code with basic auth", async () => {
    const fetch = vi.fn(async () => json(200, { available_phone_numbers: [{ phone_number: "+16165550100" }, { phone_number: "garbage" }] }));
    const t = twilioTelephony({ live: true, env, fetch });
    expect(await t.searchLocalNumbers({ areaCode: "616", limit: 2 })).toEqual([{ e164: "+16165550100" }]);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${TWILIO_API_BASE}/Accounts/${SID}/AvailablePhoneNumbers/US/Local.json?AreaCode=616&VoiceEnabled=true&PageSize=2`);
    expect((init.headers as Record<string, string>).authorization).toBe(`Basic ${Buffer.from(`${SID}:${TOKEN}`).toString("base64")}`);
  });

  it("buys in a subaccount when one is named (the #12 hook), pointing the voice webhook at us", async () => {
    const fetch = vi.fn(async () => json(201, { sid: "PN" + "c".repeat(32), phone_number: "+16165550100", account_sid: SUB }));
    const t = twilioTelephony({ live: true, env, fetch });
    const out = await t.purchaseNumber({ e164: "+16165550100", voiceUrl: "https://c.test/api/telephony/twilio/voice", friendlyName: "ct-site", account: SUB });
    expect(out).toEqual({ sid: "PN" + "c".repeat(32), e164: "+16165550100", account: SUB });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${TWILIO_API_BASE}/Accounts/${SUB}/IncomingPhoneNumbers.json`);
    const form = new URLSearchParams(String(init.body));
    expect(form.get("VoiceUrl")).toBe("https://c.test/api/telephony/twilio/voice");
    expect(form.get("VoiceMethod")).toBe("POST");
  });

  it("releases a just-bought number with DELETE", async () => {
    const sid = "PN" + "c".repeat(32);
    const fetch = vi.fn(async () => new Response(null, { status: 204 }));
    const t = twilioTelephony({ live: true, env, fetch });
    await t.releasePurchased({ sid, account: SUB });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${TWILIO_API_BASE}/Accounts/${SUB}/IncomingPhoneNumbers/${sid}.json`);
    expect(init.method).toBe("DELETE");
  });

  it("an error names the kind and Twilio's code, never the token, the number or Twilio's message", async () => {
    const fetch = vi.fn(async () => json(400, { code: 21422, message: `number +16165550100 not available for ${TOKEN}` }));
    const t = twilioTelephony({ live: true, env, fetch });
    const err = await t.purchaseNumber({ e164: "+16165550100", voiceUrl: "https://c.test/v", friendlyName: "ct" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TelephonyError);
    expect(err).toMatchObject({ kind: "refused", twilioCode: 21422 });
    const text = `${(err as Error).message} ${JSON.stringify(err)}`;
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain("5550100");
  });

  it("refuses bad input before any request", async () => {
    const fetch = vi.fn();
    const t = twilioTelephony({ live: true, env, fetch });
    await expect(t.searchLocalNumbers({ areaCode: "1x6" })).rejects.toMatchObject({ kind: "invalid_request" });
    await expect(t.purchaseNumber({ e164: "+16165550100", voiceUrl: "http://plain.test/v", friendlyName: "ct" })).rejects.toMatchObject({ kind: "invalid_request" });
    await expect(t.searchLocalNumbers({ areaCode: "616", account: "nope" })).rejects.toMatchObject({ kind: "invalid_request" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("a transport failure or a 5xx is upstream", async () => {
    const t1 = twilioTelephony({ live: true, env, fetch: vi.fn(async () => { throw new Error("socket"); }) });
    await expect(t1.searchLocalNumbers({ areaCode: "616" })).rejects.toMatchObject({ kind: "upstream" });
    const t2 = twilioTelephony({ live: true, env, fetch: vi.fn(async () => json(503, {})) });
    await expect(t2.searchLocalNumbers({ areaCode: "616" })).rejects.toMatchObject({ kind: "upstream" });
  });
});

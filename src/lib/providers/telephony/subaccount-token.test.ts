import { describe, expect, it } from "vitest";
import { resolveWebhookAuthToken, twilioSignature, verifyTwilioSignature } from "./signature";
import { SUBACCOUNT_TOKEN_TTL_MS, twilioSubaccountTokens, TWILIO_API_BASE } from "./twilio";

/** Issue #12 / #68: the subaccount webhook-signing token, asked of a mock Twilio. Nothing here reaches Twilio. */

const MAIN = "AC" + "a".repeat(32);
const SUB = "AC" + "b".repeat(32);
const OTHER = "AC" + "c".repeat(32);
const ENV = { TWILIO_ACCOUNT_SID: MAIN, TWILIO_AUTH_TOKEN: "fake-main-token-0123456789" };
const SUB_TOKEN = "fake-sub-token-0123456789ab";

type Call = { url: string; init?: RequestInit };

function mockTwilio(body: unknown, status = 200) {
  const calls: Call[] = [];
  const fetch = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  };
  return { calls, fetch };
}

const active = { sid: SUB, owner_account_sid: MAIN, status: "active", auth_token: SUB_TOKEN };

describe("twilioSubaccountTokens", () => {
  it("with live false asks nothing and answers null", async () => {
    const t = mockTwilio(active);
    const tokens = twilioSubaccountTokens({ live: false, env: ENV, fetch: t.fetch });
    expect(await tokens.authToken(SUB)).toBeNull();
    expect(t.calls).toHaveLength(0);
  });

  it("asks GET Accounts/{sub}.json with the main credentials and answers the subaccount's token", async () => {
    const t = mockTwilio(active);
    const tokens = twilioSubaccountTokens({ live: true, env: ENV, fetch: t.fetch });
    expect(await tokens.authToken(SUB)).toBe(SUB_TOKEN);
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]!.url).toBe(`${TWILIO_API_BASE}/Accounts/${SUB}.json`);
    expect(t.calls[0]!.init?.method).toBe("GET");
    const auth = (t.calls[0]!.init?.headers as Record<string, string>).authorization;
    expect(auth).toBe(`Basic ${Buffer.from(`${MAIN}:${ENV.TWILIO_AUTH_TOKEN}`).toString("base64")}`);
  });

  it("keeps the token in memory for the TTL, then asks again", async () => {
    const t = mockTwilio(active);
    let clock = 0;
    const tokens = twilioSubaccountTokens({ live: true, env: ENV, fetch: t.fetch, now: () => clock });
    await tokens.authToken(SUB);
    clock = SUBACCOUNT_TOKEN_TTL_MS - 1;
    await tokens.authToken(SUB);
    expect(t.calls).toHaveLength(1);
    clock = SUBACCOUNT_TOKEN_TTL_MS + 1;
    await tokens.authToken(SUB);
    expect(t.calls).toHaveLength(2);
  });

  it.each([
    ["another owner", { ...active, owner_account_sid: OTHER }],
    ["another sid", { ...active, sid: OTHER }],
    ["a suspended subaccount", { ...active, status: "suspended" }],
    ["a closed subaccount", { ...active, status: "closed" }],
    ["no token", { ...active, auth_token: undefined }],
    ["a short token", { ...active, auth_token: "short" }],
    ["no body", null],
  ])("refuses %s", async (_name, body) => {
    const t = mockTwilio(body);
    expect(await twilioSubaccountTokens({ live: true, env: ENV, fetch: t.fetch }).authToken(SUB)).toBeNull();
  });

  it("refuses an HTTP error, a network error, missing main credentials, a bad sid and the main sid", async () => {
    expect(await twilioSubaccountTokens({ live: true, env: ENV, fetch: mockTwilio({ code: 20404 }, 404).fetch }).authToken(SUB)).toBeNull();
    const down = async (): Promise<Response> => {
      throw new Error("network down");
    };
    expect(await twilioSubaccountTokens({ live: true, env: ENV, fetch: down }).authToken(SUB)).toBeNull();
    const t = mockTwilio(active);
    expect(await twilioSubaccountTokens({ live: true, env: {}, fetch: t.fetch }).authToken(SUB)).toBeNull();
    expect(await twilioSubaccountTokens({ live: true, env: ENV, fetch: t.fetch }).authToken("not-a-sid")).toBeNull();
    expect(await twilioSubaccountTokens({ live: true, env: ENV, fetch: t.fetch }).authToken(MAIN)).toBeNull();
    expect(t.calls).toHaveLength(0);
  });

  it("does not cache a refusal", async () => {
    let body: unknown = { ...active, status: "suspended" };
    const calls: string[] = [];
    const fetch = async (url: string) => {
      calls.push(url);
      return new Response(JSON.stringify(body), { status: 200 });
    };
    const tokens = twilioSubaccountTokens({ live: true, env: ENV, fetch });
    expect(await tokens.authToken(SUB)).toBeNull();
    body = active;
    expect(await tokens.authToken(SUB)).toBe(SUB_TOKEN);
    expect(calls).toHaveLength(2);
  });
});

describe("resolveWebhookAuthToken", () => {
  const URL = "https://customerready.app/api/telephony/twilio/sms";
  const params: Array<[string, string]> = [["AccountSid", SUB], ["Body", "hi"]];

  it("a delivery signed with the subaccount's token verifies through the async lookup", async () => {
    const t = mockTwilio(active);
    const tokens = twilioSubaccountTokens({ live: true, env: ENV, fetch: t.fetch });
    const token = await resolveWebhookAuthToken(SUB, ENV, (sid) => tokens.authToken(sid));
    const header = twilioSignature(SUB_TOKEN, URL, params);
    expect(verifyTwilioSignature({ url: URL, params, header, token }).ok).toBe(true);
    const forged = twilioSignature(ENV.TWILIO_AUTH_TOKEN, URL, params);
    expect(verifyTwilioSignature({ url: URL, params, header: forged, token }).ok).toBe(false);
  });

  it("uses the main token for the main account without asking the lookup", async () => {
    let asked = 0;
    const lookup = async () => {
      asked++;
      return SUB_TOKEN;
    };
    expect(await resolveWebhookAuthToken(MAIN, ENV, lookup)).toBe(ENV.TWILIO_AUTH_TOKEN);
    expect(asked).toBe(0);
  });

  it("is null for a throwing lookup, a short answer, a bad sid, no sid and no lookup", async () => {
    expect(
      await resolveWebhookAuthToken(SUB, ENV, async () => {
        throw new Error("boom");
      }),
    ).toBeNull();
    expect(await resolveWebhookAuthToken(SUB, ENV, () => "short")).toBeNull();
    expect(await resolveWebhookAuthToken("not-a-sid", ENV, () => SUB_TOKEN)).toBeNull();
    expect(await resolveWebhookAuthToken(null, ENV, () => SUB_TOKEN)).toBeNull();
    expect(await resolveWebhookAuthToken(SUB, ENV)).toBeNull();
  });
});

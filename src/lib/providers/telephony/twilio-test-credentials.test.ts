import { describe, expect, it } from "vitest";
import { GROWTH_SMS_ALERTS_LIVE } from "@/app/_lib/growth-sms/flag";
import { SMS_TEXT_BACK_LIVE } from "@/app/_lib/sms/flag";
import { CALL_TRACKING_LIVE } from "@/app/_lib/call-tracking/flag";
import { unwiredSmsSender } from "./sms";
import { TWILIO_API_BASE, twilioMessaging } from "./twilio";
import { TelephonyError } from "./types";

/**
 * Issue #68: proof that the existing `twilioMessaging` sends through Twilio,
 * using Twilio's TEST credentials only (https://www.twilio.com/docs/iam/test-credentials).
 *
 *   TWILIO_TEST_ACCOUNT_SID=AC... TWILIO_TEST_AUTH_TOKEN=... npx vitest run twilio-test-credentials
 *
 * Test credentials are free, deliver nothing to a handset and touch no live
 * number. From is Twilio's magic +15005550006 ("valid, can send"); To is a
 * fictional 555-01xx number. The live auth token (TWILIO_AUTH_TOKEN) is never
 * read here: the test credentials are passed in under the names the client
 * reads, in this test only. Nothing prints the token; only the message SID and
 * Twilio's status are logged. Without both env names the live block is skipped.
 *
 * This is the only caller in the repo that passes `live: true` outside a mocked
 * fetch. Production stays on `unwiredSmsSender()` with every flag false.
 */

const MAGIC_FROM = "+15005550006";
const FICTIONAL_TO = "+16165550177";
const TEST_SID = process.env.TWILIO_TEST_ACCOUNT_SID;
const TEST_TOKEN = process.env.TWILIO_TEST_AUTH_TOKEN;
const haveTestCreds = Boolean(TEST_SID && TEST_TOKEN);

describe("Twilio test credentials: production stays dark", () => {
  it("every texting and call flag is false on main", () => {
    expect(GROWTH_SMS_ALERTS_LIVE).toBe(false);
    expect(SMS_TEXT_BACK_LIVE).toBe(false);
    expect(CALL_TRACKING_LIVE).toBe(false);
  });

  it("the production owner-alert sender approves no campaign and refuses to send", async () => {
    const s = unwiredSmsSender();
    expect(await s.campaignApproved({ kind: "platform" })).toBe(false);
    await expect(s.send({ channel: { kind: "platform" }, to: FICTIONAL_TO, body: "x" })).rejects.toMatchObject({ kind: "disabled" });
  });

  it("with live false the client makes no HTTP request, even with credentials present", async () => {
    let calls = 0;
    const fetch = async () => {
      calls += 1;
      return new Response("{}", { status: 201 });
    };
    const env = { TWILIO_ACCOUNT_SID: `AC${"a".repeat(32)}`, TWILIO_AUTH_TOKEN: "test-auth-token-0123456789" };
    const err = await twilioMessaging({ live: false, env, fetch })
      .sendSms({ account: env.TWILIO_ACCOUNT_SID, from: MAGIC_FROM, to: FICTIONAL_TO, body: "CustomerReady test" })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TelephonyError);
    expect(err).toMatchObject({ kind: "disabled" });
    expect(calls).toBe(0);
  });
});

describe.skipIf(!haveTestCreds)("Twilio test credentials: one simulated Messages send (TWILIO_TEST_ACCOUNT_SID, TWILIO_TEST_AUTH_TOKEN)", () => {
  it("POSTs Messages.json from +15005550006 and gets a message SID back, not a delivered message", async () => {
    const seen: { url?: string; status?: unknown } = {};
    const fetch = async (url: string, init?: RequestInit) => {
      seen.url = url;
      const res = await globalThis.fetch(url, init);
      const json = (await res.clone().json().catch(() => null)) as { status?: unknown } | null;
      seen.status = json?.status;
      return res;
    };
    const env = { TWILIO_ACCOUNT_SID: TEST_SID, TWILIO_AUTH_TOKEN: TEST_TOKEN };
    const out = await twilioMessaging({ live: true, env, fetch }).sendSms({
      account: TEST_SID!,
      from: MAGIC_FROM,
      to: FICTIONAL_TO,
      body: "CustomerReady owner alert test (Twilio test credentials, not delivered)",
    });
    expect(seen.url).toBe(`${TWILIO_API_BASE}/Accounts/${TEST_SID}/Messages.json`);
    expect(out.sid).toMatch(/^SM[0-9a-f]{32}$/);
    expect(out.segments).toBeGreaterThanOrEqual(1);
    expect(seen.status).not.toBe("delivered");
    // The SID and status are not secrets; the token never appears here.
    console.info(`twilio test send: sid=${out.sid} status=${String(seen.status)}`);
  });
});

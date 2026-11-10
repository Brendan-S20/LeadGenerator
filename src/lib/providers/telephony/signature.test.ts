import { describe, expect, it } from "vitest";
import { signedPayload, twilioSignature, verifyTwilioSignature, webhookAuthToken } from "./signature";

/**
 * Issue #11 acceptance: webhooks verify the Twilio signature and reject
 * unsigned requests. Mock deliveries only; no live callback.
 */

const TOKEN = "test-token-0123456789abcdef";
const URL_ = "https://control.example.test/api/telephony/twilio/voice";
const PARAMS: Array<[string, string]> = [
  ["To", "+16165550100"],
  ["From", "+13135550199"],
  ["CallSid", "CA" + "1".repeat(32)],
  ["AccountSid", "AC" + "2".repeat(32)],
];

describe("verifyTwilioSignature", () => {
  it("signs the URL then each field name and value in name order", () => {
    expect(signedPayload("https://x.test/a?b=1", [["b", "2"], ["a", "1"]])).toBe("https://x.test/a?b=1a1b2");
  });

  it("matches Twilio's published example", () => {
    // From Twilio's webhook security documentation.
    const sig = twilioSignature("12345", "https://mycompany.com/myapp.php?foo=1&bar=2", [
      ["CallSid", "CA1234567890ABCDE"],
      ["Caller", "+12349013030"],
      ["Digits", "1234"],
      ["From", "+12349013030"],
      ["To", "+18005551212"],
    ]);
    expect(sig).toBe("0/KCTR6DLpKmkAf8muzZqo1nDgQ=");
  });

  it("accepts a correctly signed delivery", () => {
    const header = twilioSignature(TOKEN, URL_, PARAMS);
    expect(verifyTwilioSignature({ url: URL_, params: PARAMS, header, token: TOKEN })).toEqual({ ok: true });
  });

  it("rejects an unsigned delivery", () => {
    expect(verifyTwilioSignature({ url: URL_, params: PARAMS, header: null, token: TOKEN })).toEqual({ ok: false, problem: "no_header" });
    expect(verifyTwilioSignature({ url: URL_, params: PARAMS, header: "", token: TOKEN })).toEqual({ ok: false, problem: "no_header" });
  });

  it("rejects a malformed header unread", () => {
    expect(verifyTwilioSignature({ url: URL_, params: PARAMS, header: "not-base64!", token: TOKEN })).toEqual({ ok: false, problem: "malformed_header" });
  });

  it("rejects a changed field, a changed URL and the wrong token", () => {
    const header = twilioSignature(TOKEN, URL_, PARAMS);
    const tampered = PARAMS.map(([k, v]) => [k, k === "From" ? "+19995550000" : v] as [string, string]);
    expect(verifyTwilioSignature({ url: URL_, params: tampered, header, token: TOKEN })).toEqual({ ok: false, problem: "mismatch" });
    expect(verifyTwilioSignature({ url: URL_ + "?x=1", params: PARAMS, header, token: TOKEN })).toEqual({ ok: false, problem: "mismatch" });
    expect(verifyTwilioSignature({ url: URL_, params: PARAMS, header, token: "another-token-0123456789" })).toEqual({ ok: false, problem: "mismatch" });
  });

  it("refuses with no token configured, even for a signed delivery", () => {
    const header = twilioSignature(TOKEN, URL_, PARAMS);
    expect(verifyTwilioSignature({ url: URL_, params: PARAMS, header, token: undefined })).toEqual({ ok: false, problem: "no_token" });
    expect(verifyTwilioSignature({ url: URL_, params: PARAMS, header, token: "" })).toEqual({ ok: false, problem: "no_token" });
  });
});

describe("webhookAuthToken", () => {
  const env = { TWILIO_ACCOUNT_SID: "AC" + "2".repeat(32), TWILIO_AUTH_TOKEN: TOKEN };
  it("is the main token only for the main account's deliveries", () => {
    expect(webhookAuthToken("AC" + "2".repeat(32), env)).toBe(TOKEN);
    expect(webhookAuthToken("AC" + "3".repeat(32), env)).toBeNull();
    expect(webhookAuthToken(null, env)).toBeNull();
  });
  it("is null with nothing configured", () => {
    expect(webhookAuthToken("AC" + "2".repeat(32), {})).toBeNull();
  });
});

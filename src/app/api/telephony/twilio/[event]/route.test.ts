import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "./route";
import { twilioSignature } from "@/lib/providers/telephony";

/**
 * The committed route, with the committed flag (false): every delivery is
 * 404, signed or not, and nothing is read. The signature rules themselves are
 * covered in `webhook.test.ts` with the flag passed in.
 */

function post(event: string, signature: string | null) {
  const body = new URLSearchParams({ CallSid: `CA${"1".repeat(32)}`, To: "+16165550100", From: "+12485550111" }).toString();
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
  if (signature) headers["x-twilio-signature"] = signature;
  return POST(new NextRequest(`https://control.example.test/api/telephony/twilio/${event}`, { method: "POST", body, headers }), {
    params: Promise.resolve({ event }),
  });
}

describe("POST /api/telephony/twilio/[event] with CALL_TRACKING_LIVE false", () => {
  it("answers 404 to an unsigned delivery", async () => {
    const res = await post("voice", null);
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("answers 404 to a signed one too: dark means dark", async () => {
    const res = await post("voice", twilioSignature("any-token-0123456789", "https://control.example.test/api/telephony/twilio/voice", []));
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain("<Dial");
  });
});

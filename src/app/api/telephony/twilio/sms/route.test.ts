import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { SMS_TEXT_BACK_LIVE } from "@/app/_lib/sms/flag";
import { POST as smsPost } from "./route";
import { POST as textbackPost } from "../textback/route";

/** Issue #12: the texting routes are dark. With the flag false both answer 404 to anything, signed or not. */
describe("texting routes while SMS_TEXT_BACK_LIVE is false", () => {
  it("the flag is false", () => {
    expect(SMS_TEXT_BACK_LIVE).toBe(false);
  });

  it("POST /api/telephony/twilio/sms and /textback answer 404, no-store", async () => {
    for (const [path, post] of [
      ["sms", smsPost],
      ["textback", textbackPost],
    ] as const) {
      const res = await post(
        new NextRequest(`https://control.example.test/api/telephony/twilio/${path}`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": "AAAAAAAAAAAAAAAAAAAAAAAAAAA=" },
          body: "From=%2B16165550177&To=%2B16165550100&Body=STOP",
        }),
      );
      expect(res.status).toBe(404);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
  });
});

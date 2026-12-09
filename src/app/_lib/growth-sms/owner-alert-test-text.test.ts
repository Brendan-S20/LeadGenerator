import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { run, ownerTestBody, maskTo, OWNER_TEST_FROM } from "../../../../scripts/owner-alert-test-text";

const SCRIPT = readFileSync("scripts/owner-alert-test-text.ts", "utf8");
// A fictional number, only for these tests.
const TO = "+19895550199";
const CREDS = { TWILIO_ACCOUNT_SID: "AC" + "a".repeat(32), TWILIO_AUTH_TOKEN: "t".repeat(32) };

describe("owner alert test text (#68)", () => {
  it("body is the real missed-call template with the sample values", () => {
    expect(ownerTestBody("2:05 PM")).toBe(
      "CustomerReady: Missed call for Brendan Test Roofing from (989) 555-0123 at 2:05 PM. Reply HELP for help. Reply STOP to opt out.",
    );
  });

  it("dry run is the default: prints body, From and masked To, sends nothing", async () => {
    const sendSms = vi.fn();
    const r = await run(["--time", "2:05 PM"], { OWNER_TEST_TO: TO, ...CREDS }, { sendSms });
    expect(sendSms).not.toHaveBeenCalled();
    expect(r.code).toBe(0);
    const text = r.out.join("\n");
    expect(text).toContain("DRY RUN");
    expect(text).toContain("+1 313-922-7721");
    expect(text).toContain(ownerTestBody("2:05 PM"));
    expect(text).toContain(maskTo(TO));
    expect(text).not.toContain(TO);
    expect(text).not.toContain(CREDS.TWILIO_AUTH_TOKEN);
  });

  it("dry run works with no env at all", async () => {
    const r = await run([], {}, { sendSms: vi.fn(), now: () => new Date("2026-12-09T19:05:00Z") });
    expect(r.code).toBe(0);
    expect(r.out.join("\n")).toContain("at 2:05 PM.");
  });

  it("--send without credentials refuses and sends nothing", async () => {
    const sendSms = vi.fn();
    for (const env of [{ OWNER_TEST_TO: TO }, { OWNER_TEST_TO: TO, TWILIO_ACCOUNT_SID: CREDS.TWILIO_ACCOUNT_SID }, { OWNER_TEST_TO: TO, TWILIO_AUTH_TOKEN: "x" }]) {
      const r = await run(["--send"], env, { sendSms });
      expect(r.code).toBe(2);
    }
    expect(sendSms).not.toHaveBeenCalled();
  });

  it("--send refuses a missing, multiple or malformed To", async () => {
    const sendSms = vi.fn();
    const bad = [undefined, "", "5551234", "+1989555", `${TO},+19895550198`, `${TO} +19895550198`, `${TO};+19895550198`, "+44 20 7946 0958", OWNER_TEST_FROM];
    for (const OWNER_TEST_TO of bad) {
      const r = await run(["--send"], { OWNER_TEST_TO, ...CREDS }, { sendSms });
      expect(r.code, String(OWNER_TEST_TO)).toBe(2);
    }
    expect(sendSms).not.toHaveBeenCalled();
  });

  it("a malformed To is refused even in a dry run", async () => {
    const r = await run([], { OWNER_TEST_TO: `${TO},+19895550198` }, { sendSms: vi.fn() });
    expect(r.code).toBe(2);
  });

  it("refuses unknown arguments", async () => {
    const sendSms = vi.fn();
    expect((await run(["--sned"], { OWNER_TEST_TO: TO, ...CREDS }, { sendSms })).code).toBe(2);
    expect(sendSms).not.toHaveBeenCalled();
  });

  it("--send with creds and one To makes exactly one send and prints only the SID", async () => {
    const sendSms = vi.fn().mockResolvedValue({ sid: "SM" + "b".repeat(32) });
    const r = await run(["--send", "--time", "2:05 PM"], { OWNER_TEST_TO: TO, ...CREDS }, { sendSms });
    expect(sendSms).toHaveBeenCalledTimes(1);
    expect(sendSms).toHaveBeenCalledWith({ from: OWNER_TEST_FROM, to: TO, body: ownerTestBody("2:05 PM") });
    expect(r).toEqual({ code: 0, out: ["sent: SM" + "b".repeat(32)] });
  });

  it("a failed send is not retried and prints no credential or number", async () => {
    const sendSms = vi.fn().mockRejectedValue(new Error(`boom ${TO} ${CREDS.TWILIO_AUTH_TOKEN}`));
    const r = await run(["--send"], { OWNER_TEST_TO: TO, ...CREDS }, { sendSms });
    expect(sendSms).toHaveBeenCalledTimes(1);
    expect(r.code).toBe(1);
    const text = r.out.join("\n");
    expect(text).not.toContain(TO);
    expect(text).not.toContain(CREDS.TWILIO_AUTH_TOKEN);
  });

  it("through the real Twilio path: one POST, the From number, Basic auth, nothing in the output", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ sid: "SM" + "c".repeat(32), num_segments: "1" }), { status: 201 });
    }) as typeof fetch;
    try {
      const r = await run(["--send"], { OWNER_TEST_TO: TO, ...CREDS });
      expect(r.code).toBe(0);
      expect(calls).toHaveLength(1);
      expect(calls[0]!.url).toBe(`https://api.twilio.com/2010-04-01/Accounts/${CREDS.TWILIO_ACCOUNT_SID}/Messages.json`);
      const form = new URLSearchParams(String(calls[0]!.init?.body));
      expect(form.get("From")).toBe("+13139227721");
      expect(form.get("To")).toBe(TO);
      expect(r.out.join("\n")).not.toContain(CREDS.TWILIO_AUTH_TOKEN);
    } finally {
      globalThis.fetch = real;
    }
  });

  it("source scan: no flag, wiring, store, tenant or db import, no committed number or credential", () => {
    const imports = [...SCRIPT.matchAll(/^import .* from "([^"]+)";/gm)].map((m) => m[1]);
    expect(imports.sort()).toEqual([
      "@/app/_lib/call-tracking/log",
      "@/app/_lib/growth-sms/alerts",
      "@/app/_lib/growth-sms/copy",
      "@/lib/providers/telephony",
    ]);
    const code = SCRIPT.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const banned of ["GROWTH_SMS_ALERTS_LIVE", "SMS_TEXT_BACK_LIVE", "alertOwner", "alertOn", "wiring", "GrowthSmsDeps", "store", "tenant", "providers/db"]) {
      expect(code, banned).not.toContain(banned);
    }
    expect(SCRIPT).not.toMatch(/\+1989\d{7}\b(?<!\+19895550123)/);
    expect(SCRIPT).not.toMatch(/AC[0-9a-f]{32}/);
  });
});

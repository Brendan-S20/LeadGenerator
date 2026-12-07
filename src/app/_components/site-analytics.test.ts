import { describe, expect, it } from "vitest";
import { beforeSend } from "./site-analytics";
import { analyticsSafeUrl } from "@/app/_lib/analytics/safe-url";

/**
 * Issue #504: a claim link is `/claim/<slug>?k=<token>`, and the token gates
 * the claim. Whatever the analytics script is about to send, page view or
 * custom event, must not carry it.
 */
const TOKEN = "SECRET-TEST-TOKEN-504";
const HOST = "https://customerready.app";

function sent(type: "pageview" | "event", url: string): string {
  const out = beforeSend({ type, url });
  expect(out).not.toBeNull();
  return JSON.stringify(out);
}

describe("issue #504: no token reaches the analytics payload", () => {
  it("drops the claim link's ?k= token from a page view and from a custom event", () => {
    for (const type of ["pageview", "event"] as const) {
      const payload = sent(type, `${HOST}/claim/alpha-roofing?k=${TOKEN}`);
      expect(payload).not.toContain(TOKEN);
      expect(payload).toContain(`${HOST}/claim/alpha-roofing`);
    }
  });

  it("drops a token whatever its parameter is called, its position, its encoding or a fragment", () => {
    const addresses = [
      `${HOST}/claim/alpha-roofing?sent=1&k=${TOKEN}&retry=1`,
      `${HOST}/claim/alpha-roofing?k=${TOKEN}&k=${TOKEN}`,
      `${HOST}/claim/alpha-roofing?K=${encodeURIComponent(TOKEN)}`,
      `${HOST}/account/verify?token=${TOKEN}`,
      `${HOST}/account?session=${TOKEN}`,
      `${HOST}/checkout/cs_test_1?returned=1&code=${TOKEN}`,
      `${HOST}/start#k=${TOKEN}`,
    ];
    for (const url of addresses) expect(sent("pageview", url)).not.toContain(TOKEN);
  });

  it("keeps campaign tags, cleaned, and the path", () => {
    expect(analyticsSafeUrl(`${HOST}/start?utm_source=News&utm_campaign=Spring&k=${TOKEN}`)).toBe(
      `${HOST}/start?utm_source=news&utm_campaign=spring`,
    );
    expect(analyticsSafeUrl(`${HOST}/start?utm_source=owner@example.com`)).toBe(`${HOST}/start?utm_source=%28redacted%29`);
    expect(analyticsSafeUrl(`${HOST}/pricing`)).toBe(`${HOST}/pricing`);
  });

  it("sends nothing for an address it cannot read", () => {
    expect(analyticsSafeUrl(`not a url ?k=${TOKEN}`)).toBe("");
  });
});

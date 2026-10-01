import { describe, expect, it } from "vitest";
import { checkLeadToken, issueLeadToken, LEAD_TOKEN_MAX_AGE_MS, LEAD_TOKEN_MIN_AGE_MS } from "./token";

/**
 * ADR-0028 decision 3, the time trap: a per-response HMAC over the slug and
 * the issue time, accepted from 3 seconds to 24 hours old.
 */

const SECRET = "k".repeat(40);
const T0 = new Date("2026-10-01T12:00:00Z");
const at = (ms: number) => new Date(T0.getTime() + ms);

describe("lead form time trap", () => {
  it("accepts a token between 3 seconds and 24 hours old, for its own slug", () => {
    const token = issueLeadToken("vandenberg-roofing", SECRET, T0);
    expect(LEAD_TOKEN_MIN_AGE_MS).toBe(3_000);
    expect(LEAD_TOKEN_MAX_AGE_MS).toBe(24 * 3_600_000);
    expect(checkLeadToken(token, "vandenberg-roofing", SECRET, at(3_000))).toBe("ok");
    expect(checkLeadToken(token, "vandenberg-roofing", SECRET, at(LEAD_TOKEN_MAX_AGE_MS))).toBe("ok");
  });

  it("is too fast under 3 seconds and expired past 24 hours", () => {
    const token = issueLeadToken("vandenberg-roofing", SECRET, T0);
    expect(checkLeadToken(token, "vandenberg-roofing", SECRET, at(2_999))).toBe("too_fast");
    expect(checkLeadToken(token, "vandenberg-roofing", SECRET, at(LEAD_TOKEN_MAX_AGE_MS + 1))).toBe("expired");
  });

  it("is forged for another slug, another secret, an edited time, a future time, or garbage", () => {
    const token = issueLeadToken("vandenberg-roofing", SECRET, T0);
    const later = at(10_000);
    expect(checkLeadToken(token, "other-roofing", SECRET, later)).toBe("forged");
    expect(checkLeadToken(token, "vandenberg-roofing", "z".repeat(40), later)).toBe("forged");
    const [, sig] = token.split(".");
    expect(checkLeadToken(`${T0.getTime() - 60_000}.${sig}`, "vandenberg-roofing", SECRET, later)).toBe("forged");
    const future = issueLeadToken("vandenberg-roofing", SECRET, at(120_000));
    expect(checkLeadToken(future, "vandenberg-roofing", SECRET, later)).toBe("forged");
    for (const bad of [undefined, null, "", "abc", "1.2.3", 42]) {
      expect(checkLeadToken(bad, "vandenberg-roofing", SECRET, later), String(bad)).toBe("forged");
    }
  });
});

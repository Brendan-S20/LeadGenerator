import { describe, expect, it } from "vitest";
import {
  checkOperatorToken,
  constantTimeEquals,
  operatorToken,
  OPS_TOKEN_MIN_LENGTH,
  type OpsEnv,
} from "./gate";

const TOKEN = "z".repeat(OPS_TOKEN_MIN_LENGTH);
const env: OpsEnv = { OPS_TOKEN: TOKEN };

describe("operatorToken", () => {
  it("reads and trims a configured token", () => {
    expect(operatorToken({ OPS_TOKEN: `  ${TOKEN}  ` })).toBe(TOKEN);
  });

  it("treats an unset, empty or short token as not configured", () => {
    expect(operatorToken({})).toBeNull();
    expect(operatorToken({ OPS_TOKEN: "" })).toBeNull();
    expect(operatorToken({ OPS_TOKEN: "changeme" })).toBeNull();
    expect(operatorToken({ OPS_TOKEN: "z".repeat(OPS_TOKEN_MIN_LENGTH - 1) })).toBeNull();
  });
});

describe("checkOperatorToken", () => {
  it("admits the exact configured token", () => {
    expect(checkOperatorToken(TOKEN, env)).toEqual({ ok: true });
  });

  it("refuses a missing token", () => {
    expect(checkOperatorToken(null, env)).toEqual({ ok: false, reason: "missing" });
    expect(checkOperatorToken(undefined, env)).toEqual({ ok: false, reason: "missing" });
    expect(checkOperatorToken("", env)).toEqual({ ok: false, reason: "missing" });
  });

  it("refuses a wrong token, including a prefix and a token with trailing space", () => {
    expect(checkOperatorToken("z".repeat(OPS_TOKEN_MIN_LENGTH - 1) + "y", env)).toEqual({
      ok: false,
      reason: "mismatch",
    });
    expect(checkOperatorToken(TOKEN.slice(0, -1), env)).toEqual({ ok: false, reason: "mismatch" });
    expect(checkOperatorToken(`${TOKEN} `, env)).toEqual({ ok: false, reason: "mismatch" });
  });

  it("fails closed when OPS_TOKEN is unset: the right-looking token still does not admit", () => {
    // The gate's most important property. A deployment that forgot the
    // variable must expose nothing, not everything.
    expect(checkOperatorToken(TOKEN, {})).toEqual({ ok: false, reason: "not_configured" });
    expect(checkOperatorToken(null, {})).toEqual({ ok: false, reason: "not_configured" });
  });

  it("fails closed when OPS_TOKEN is too short to be a secret, even presented exactly", () => {
    const weak = "abc";
    expect(checkOperatorToken(weak, { OPS_TOKEN: weak })).toEqual({ ok: false, reason: "not_configured" });
  });
});

describe("constantTimeEquals", () => {
  it("is true only for identical strings", () => {
    expect(constantTimeEquals("abc", "abc")).toBe(true);
    expect(constantTimeEquals("abc", "abd")).toBe(false);
    expect(constantTimeEquals("abc", "ab")).toBe(false);
    expect(constantTimeEquals("", "")).toBe(true);
  });
});

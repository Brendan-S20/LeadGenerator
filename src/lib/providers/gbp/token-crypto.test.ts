import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptToken, encryptToken, readTokenKey } from "./token-crypto";

describe("refresh token encryption (issue #64)", () => {
  const key = randomBytes(32);

  it("round-trips, and two encryptions of one token differ", () => {
    const a = encryptToken("1//refresh-token", key);
    const b = encryptToken("1//refresh-token", key);
    expect(decryptToken(a, key)).toBe("1//refresh-token");
    expect(a.equals(b)).toBe(false);
    expect(a.toString("utf8")).not.toContain("refresh-token");
  });

  it("refuses a wrong key and a tampered ciphertext", () => {
    const stored = encryptToken("1//refresh-token", key);
    expect(() => decryptToken(stored, randomBytes(32))).toThrow(/did not open/);
    const tampered = Buffer.from(stored);
    tampered[tampered.length - 1] = tampered[tampered.length - 1]! ^ 1;
    expect(() => decryptToken(tampered, key)).toThrow(/did not open/);
  });

  it("reads a hex or base64 key and refuses anything else, naming only the variable", () => {
    expect(readTokenKey({ GBP_TOKEN_ENCRYPTION_KEY: key.toString("hex") }).equals(key)).toBe(true);
    expect(readTokenKey({ GBP_TOKEN_ENCRYPTION_KEY: key.toString("base64") }).equals(key)).toBe(true);
    for (const bad of [undefined, "", "short", randomBytes(16).toString("hex")]) {
      expect(() => readTokenKey({ GBP_TOKEN_ENCRYPTION_KEY: bad })).toThrow(/^GBP_TOKEN_ENCRYPTION_KEY must be 32 bytes/);
    }
  });
});

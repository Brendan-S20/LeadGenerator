import { createHmac, scryptSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  checkOperatorSession,
  digestEquals,
  hashOperatorSecret,
  mintOperatorSession,
  mintWriteSession,
  operatorToken,
  OPS_SESSION_KEY_SALT,
  OPS_SESSION_MAX_AGE_SECONDS,
  OPS_SESSION_SIGNING_SECRET_ENV,
  OPS_TOKEN_MIN_LENGTH,
  verifyOperatorPassphrase,
  verifyOperatorSecret,
  WEAK_OPS_TOKEN_WARNING,
  type OpsEnv,
} from "./gate";

const TOKEN = "z".repeat(OPS_TOKEN_MIN_LENGTH);
const env: OpsEnv = { OPS_TOKEN: TOKEN };
const NOW = new Date("2026-09-24T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;

/** The derivation ADR-0018 records, written out independently of gate.ts. */
function derivedKey(passphrase: string): Buffer {
  return scryptSync(passphrase, "northlight-ops-session-v2", 32, { N: 16384, r: 8, p: 1 });
}

function forge(key: Buffer | string, tag: string, exp: number): string {
  return `${exp}.${createHmac("sha256", key).update(`nl-ops-session/${tag}/${exp}`).digest("base64url")}`;
}

function mint(at: Date = NOW, e: OpsEnv = env): string {
  const s = mintOperatorSession({ now: at, env: e });
  if (s === null) throw new Error("expected a session");
  return s.value;
}

describe("operatorToken", () => {
  it("reads and trims the configured token", () => {
    expect(operatorToken({ OPS_TOKEN: `  ${TOKEN}  ` })).toBe(TOKEN);
  });

  it("treats unset, empty and short tokens as not configured", () => {
    expect(operatorToken({})).toBeNull();
    expect(operatorToken({ OPS_TOKEN: "" })).toBeNull();
    expect(operatorToken({ OPS_TOKEN: "changeme" })).toBeNull();
    expect(operatorToken({ OPS_TOKEN: "z".repeat(OPS_TOKEN_MIN_LENGTH - 1) })).toBeNull();
  });
});

describe("verifyOperatorPassphrase", () => {
  it("accepts the configured token, tolerating surrounding whitespace from a paste", () => {
    expect(verifyOperatorPassphrase(TOKEN, env)).toBe(true);
    expect(verifyOperatorPassphrase(`${TOKEN}\n`, env)).toBe(true);
  });

  it("rejects anything else", () => {
    expect(verifyOperatorPassphrase(`${TOKEN.slice(0, -1)}y`, env)).toBe(false);
    expect(verifyOperatorPassphrase(TOKEN.slice(0, -1), env)).toBe(false);
    expect(verifyOperatorPassphrase(`${TOKEN}z`, env)).toBe(false);
    expect(verifyOperatorPassphrase("", env)).toBe(false);
    expect(verifyOperatorPassphrase(null, env)).toBe(false);
    expect(verifyOperatorPassphrase(undefined, env)).toBe(false);
    expect(verifyOperatorPassphrase(["x"], env)).toBe(false);
  });

  it("fails closed when OPS_TOKEN is unset or weak: nothing is ever accepted", () => {
    const lines: string[] = [];
    const warn = (line: string) => lines.push(line);
    expect(verifyOperatorPassphrase(TOKEN, {}, warn)).toBe(false);
    expect(verifyOperatorPassphrase("", {}, warn)).toBe(false);
    // Unset is not misconfigured, so it logs nothing.
    expect(lines).toEqual([]);

    const weak = "correct horse battery"; // 21 characters
    expect(verifyOperatorPassphrase(weak, { OPS_TOKEN: weak }, warn)).toBe(false);
    expect(lines).toEqual([WEAK_OPS_TOKEN_WARNING]);
    expect(WEAK_OPS_TOKEN_WARNING).toContain("24 characters");
    expect(WEAK_OPS_TOKEN_WARNING).not.toContain(weak);
    expect(WEAK_OPS_TOKEN_WARNING).not.toContain("21");
  });

  it("takes a remembered passphrase: inner spaces, punctuation and any script", () => {
    const phrase = "maple ladder, quiet river 42";
    const e: OpsEnv = { OPS_TOKEN: phrase };
    expect(verifyOperatorPassphrase(phrase, e)).toBe(true);
    expect(verifyOperatorPassphrase("maple ladder, quiet river  42", e)).toBe(false);
    expect(verifyOperatorPassphrase("maple ladder quiet river 42", e)).toBe(false);
    expect(verifyOperatorPassphrase("Maple ladder, quiet river 42", e)).toBe(false);
  });

  it("matches a composed and a decomposed accent as the same letter", () => {
    const composed = "café on the corner at nine sharp";
    const decomposed = "café on the corner at nine sharp";
    expect(verifyOperatorPassphrase(decomposed, { OPS_TOKEN: composed })).toBe(true);
    expect(verifyOperatorPassphrase(composed, { OPS_TOKEN: decomposed })).toBe(true);
  });
});

describe("mintOperatorSession", () => {
  it("mints nothing when OPS_TOKEN is unset", () => {
    expect(mintOperatorSession({ now: NOW, env: {} })).toBeNull();
  });

  it("mints a 12 hour session whose value never contains the token", () => {
    const s = mintOperatorSession({ now: NOW, env });
    expect(s).not.toBeNull();
    expect(s?.expiresAt.getTime()).toBe(NOW.getTime() + OPS_SESSION_MAX_AGE_SECONDS * 1000);
    expect(OPS_SESSION_MAX_AGE_SECONDS).toBe(12 * 60 * 60);
    expect(s?.value).not.toContain(TOKEN);
    expect(s?.value).not.toContain(TOKEN.slice(0, 8));
    expect(s?.value).toMatch(/^\d{13}\.[A-Za-z0-9_-]{43}$/);
  });
});

describe("checkOperatorSession", () => {
  it("admits a freshly minted session, and one near the end of its life", () => {
    const v = mint();
    expect(checkOperatorSession(v, { now: NOW, env }).ok).toBe(true);
    expect(checkOperatorSession(v, { now: new Date(NOW.getTime() + 12 * HOUR - 1), env }).ok).toBe(true);
  });

  it("refuses an expired session", () => {
    const v = mint();
    expect(checkOperatorSession(v, { now: new Date(NOW.getTime() + 12 * HOUR), env })).toEqual({
      ok: false,
      reason: "expired",
    });
  });

  it("refuses a tampered signature and a tampered expiry", () => {
    const v = mint();
    const [exp, sig] = v.split(".") as [string, string];
    const flipped = `${exp}.${sig.slice(0, -1)}${sig.endsWith("A") ? "B" : "A"}`;
    expect(checkOperatorSession(flipped, { now: NOW, env })).toEqual({ ok: false, reason: "bad_signature" });
    // Stretching the expiry without the key breaks the signature.
    const stretched = `${Number(exp) + HOUR}.${sig}`;
    expect(checkOperatorSession(stretched, { now: NOW, env })).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("refuses the retired raw-token cookie shape and other junk", () => {
    expect(checkOperatorSession(TOKEN, { now: NOW, env })).toEqual({ ok: false, reason: "malformed" });
    expect(checkOperatorSession(`${mint()}.extra`, { now: NOW, env })).toEqual({ ok: false, reason: "malformed" });
    expect(checkOperatorSession(null, { now: NOW, env })).toEqual({ ok: false, reason: "missing" });
    expect(checkOperatorSession("", { now: NOW, env })).toEqual({ ok: false, reason: "missing" });
  });

  it("refuses every session once OPS_TOKEN rotates: rotation is the revocation", () => {
    const v = mint();
    const rotated: OpsEnv = { OPS_TOKEN: "r".repeat(OPS_TOKEN_MIN_LENGTH) };
    expect(checkOperatorSession(v, { now: NOW, env: rotated })).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("fails closed when OPS_TOKEN is unset, even for a session minted under the old one", () => {
    expect(checkOperatorSession(mint(), { now: NOW, env: {} })).toEqual({ ok: false, reason: "not_configured" });
  });

  it("refuses a validly signed session claiming more than 12 hours of life", () => {
    // Forged with the derived key, which only a leaked key or a changed
    // constant could produce; either way this code never issued it.
    const key = derivedKey(TOKEN);
    const long = forge(key, "v2", NOW.getTime() + 13 * HOUR);
    expect(checkOperatorSession(long, { now: NOW, env })).toEqual({ ok: false, reason: "expired" });
    // The same construction inside the window admits, which proves the
    // forgery above failed on its lifetime and not on its format, and pins
    // the derivation (scrypt, fixed salt, N=16384 r=8 p=1, 32 bytes, v2 tag).
    expect(checkOperatorSession(forge(key, "v2", NOW.getTime() + HOUR), { now: NOW, env }).ok).toBe(true);
    expect(OPS_SESSION_KEY_SALT).toBe("northlight-ops-session-v2");
  });

  it("refuses a v1 cookie signed with the raw passphrase, the scheme before ADR-0018's hardening", () => {
    const exp = NOW.getTime() + HOUR;
    expect(checkOperatorSession(forge(TOKEN, "v1", exp), { now: NOW, env })).toEqual({
      ok: false,
      reason: "bad_signature",
    });
    // Neither half of the old scheme survives on its own: the raw passphrase
    // as key under the new tag fails, and the derived key under the old tag
    // fails.
    expect(checkOperatorSession(forge(TOKEN, "v2", exp), { now: NOW, env }).ok).toBe(false);
    expect(checkOperatorSession(forge(derivedKey(TOKEN), "v1", exp), { now: NOW, env }).ok).toBe(false);
  });

  it("keys sessions by the derived key, so a rotated passphrase derives a different one", () => {
    const rotated = "r".repeat(OPS_TOKEN_MIN_LENGTH);
    const v = mint(NOW, { OPS_TOKEN: rotated });
    expect(checkOperatorSession(v, { now: NOW, env: { OPS_TOKEN: rotated } }).ok).toBe(true);
    expect(checkOperatorSession(v, { now: NOW, env }).ok).toBe(false);
    expect(checkOperatorSession(mint(), { now: NOW, env }).ok).toBe(true);
  });
});

describe("digestEquals", () => {
  it("compares strings of any length without throwing", () => {
    expect(digestEquals("abc", "abc")).toBe(true);
    expect(digestEquals("abc", "abcd")).toBe(false);
    expect(digestEquals("", "x".repeat(1000))).toBe(false);
  });
});

// -------------------------------------------------- write sessions and capability

const SECRET = "s".repeat(40);
const wenv: OpsEnv = { OPS_SESSION_SIGNING_SECRET: SECRET };
const SID = "11111111-1111-4111-8111-111111111111";

describe("mintWriteSession and the write capability", () => {
  it("mints nothing when the signing secret is unset or too short", () => {
    const exp = new Date(NOW.getTime() + HOUR);
    expect(mintWriteSession({ sessionId: SID, expiresAt: exp, env: {} })).toBeNull();
    expect(mintWriteSession({ sessionId: SID, expiresAt: exp, env: { OPS_SESSION_SIGNING_SECRET: "short" } })).toBeNull();
  });

  it("round-trips a write session carrying the session id and capability write", () => {
    const exp = new Date(NOW.getTime() + HOUR);
    const minted = mintWriteSession({ sessionId: SID, expiresAt: exp, env: wenv });
    expect(minted).not.toBeNull();
    const value = (minted as { value: string }).value;
    expect(value.startsWith("w1.")).toBe(true);
    expect(checkOperatorSession(value, { now: NOW, env: wenv })).toEqual({
      ok: true,
      capability: "write",
      expiresAt: exp,
      sessionId: SID,
    });
  });

  it("refuses a tampered signature, an expired write session, and an over-long one", () => {
    const exp = new Date(NOW.getTime() + HOUR);
    const value = (mintWriteSession({ sessionId: SID, expiresAt: exp, env: wenv }) as { value: string }).value;
    const parts = value.split(".") as [string, string, string, string];
    const flipped = `w1.${parts[1]}.${parts[2]}.${parts[3].slice(0, -1)}${parts[3].endsWith("A") ? "B" : "A"}`;
    expect(checkOperatorSession(flipped, { now: NOW, env: wenv })).toEqual({ ok: false, reason: "bad_signature" });

    expect(checkOperatorSession(value, { now: new Date(NOW.getTime() + 2 * HOUR), env: wenv })).toEqual({
      ok: false,
      reason: "expired",
    });

    const tooLong = (mintWriteSession({ sessionId: SID, expiresAt: new Date(NOW.getTime() + 13 * HOUR), env: wenv }) as {
      value: string;
    }).value;
    expect(checkOperatorSession(tooLong, { now: NOW, env: wenv })).toEqual({ ok: false, reason: "expired" });
  });

  it("fails closed when the signing secret is unset, so a write cookie admits nothing", () => {
    const value = (mintWriteSession({ sessionId: SID, expiresAt: new Date(NOW.getTime() + HOUR), env: wenv }) as {
      value: string;
    }).value;
    expect(checkOperatorSession(value, { now: NOW, env: {} })).toEqual({ ok: false, reason: "not_configured" });
  });

  it("a read (shared) session reports capability read and no session id", () => {
    const v = checkOperatorSession(mint(), { now: NOW, env });
    expect(v).toEqual({ ok: true, capability: "read", expiresAt: new Date(NOW.getTime() + 12 * HOUR), sessionId: null });
    // The shared passphrase's cookie is never a write cookie: it carries no
    // session id and its capability is read, whatever else is configured.
    const both: OpsEnv = { ...env, ...wenv };
    expect(checkOperatorSession(mint(NOW, both), { now: NOW, env: both })).toMatchObject({ capability: "read" });
  });
});

describe("operator secret hashing", () => {
  it("hashes with the pinned scrypt params and a random salt, never storing plaintext", () => {
    const stored = hashOperatorSecret("river maple, nine sharp");
    expect(stored).toMatch(/^scrypt\$16384\$8\$1\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
    expect(stored).not.toContain("river maple");
    // Random salt: the same passphrase hashes to two different stored values.
    expect(hashOperatorSecret("river maple, nine sharp")).not.toBe(stored);
  });

  it("verifies constant-time against the stored hash, tolerating a paste's whitespace", () => {
    const stored = hashOperatorSecret("river maple, nine sharp");
    expect(verifyOperatorSecret("river maple, nine sharp", stored)).toBe(true);
    expect(verifyOperatorSecret("  river maple, nine sharp\n", stored)).toBe(true);
    expect(verifyOperatorSecret("river maple, nine sharp!", stored)).toBe(false);
    expect(verifyOperatorSecret("River maple, nine sharp", stored)).toBe(false);
  });

  it("matches a composed and a decomposed accent as the same letter", () => {
    const composed = hashOperatorSecret("café at nine sharp");
    expect(verifyOperatorSecret("café at nine sharp", composed)).toBe(true);
  });

  it("returns false, never throws, for a non-string or a malformed stored value", () => {
    const stored = hashOperatorSecret("anything at all here");
    expect(verifyOperatorSecret(123, stored)).toBe(false);
    expect(verifyOperatorSecret(null, stored)).toBe(false);
    expect(verifyOperatorSecret("x", "not-a-hash")).toBe(false);
    expect(verifyOperatorSecret("x", "scrypt$16384$8$1$onlyfour")).toBe(false);
    expect(verifyOperatorSecret("x", "bcrypt$16384$8$1$aaaa$bbbb")).toBe(false);
  });

  it("names the env var but never a VERCEL_ prefix", () => {
    expect(OPS_SESSION_SIGNING_SECRET_ENV).toBe("OPS_SESSION_SIGNING_SECRET");
    expect(OPS_SESSION_SIGNING_SECRET_ENV.startsWith("VERCEL_")).toBe(false);
  });
});

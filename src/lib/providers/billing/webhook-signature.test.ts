import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { stripeSignatureHeader, verifyStripeSignature, WEBHOOK_TOLERANCE_SECONDS } from "./webhook-signature";

/**
 * Fixed secrets and bodies only. The expected signature is computed here with
 * `createHmac` directly, so a mistake in the module's own signer cannot make
 * its own check pass.
 */

const SECRET = "whsec_test_fixed_secret_for_unit_tests";
const OTHER_SECRET = "whsec_test_a_different_secret";
const BODY = '{"id":"evt_test_1","type":"checkout.session.completed","livemode":false}';
const T = 1_760_000_000;
const NOW = new Date(T * 1000);

function sign(body: string, secret: string, t: number): string {
  return createHmac("sha256", secret).update(`${t}.${body}`, "utf8").digest("hex");
}

function verify(header: string | null | undefined, opts: { body?: string | Uint8Array; secret?: string | null; now?: Date } = {}) {
  return verifyStripeSignature({ rawBody: opts.body ?? BODY, header, secret: opts.secret === undefined ? SECRET : opts.secret, now: opts.now ?? NOW });
}

describe("verifyStripeSignature", () => {
  it("accepts a header Stripe would send: t and one v1 over `${t}.${body}`", () => {
    expect(verify(`t=${T},v1=${sign(BODY, SECRET, T)}`)).toEqual({ ok: true, timestamp: T });
  });

  it("accepts the raw bytes as well as the text, and the test signer matches an independent HMAC", () => {
    const bytes = new TextEncoder().encode(BODY);
    expect(verify(`t=${T},v1=${sign(BODY, SECRET, T)}`, { body: bytes })).toEqual({ ok: true, timestamp: T });
    expect(stripeSignatureHeader(BODY, SECRET, T)).toBe(`t=${T},v1=${sign(BODY, SECRET, T)}`);
  });

  it("refuses the wrong secret", () => {
    expect(verify(`t=${T},v1=${sign(BODY, OTHER_SECRET, T)}`)).toEqual({ ok: false, problem: "mismatch" });
  });

  it("refuses a body changed by one byte", () => {
    expect(verify(`t=${T},v1=${sign(BODY, SECRET, T)}`, { body: BODY.replace("false", "true ") })).toEqual({ ok: false, problem: "mismatch" });
  });

  it("refuses a signature moved to another timestamp (the timestamp is signed)", () => {
    expect(verify(`t=${T + 1},v1=${sign(BODY, SECRET, T)}`)).toEqual({ ok: false, problem: "mismatch" });
  });

  it("refuses a replay outside the 300 second tolerance, either side, and accepts the edge", () => {
    expect(WEBHOOK_TOLERANCE_SECONDS).toBe(300);
    const header = `t=${T},v1=${sign(BODY, SECRET, T)}`;
    expect(verify(header, { now: new Date((T + 300) * 1000) }).ok).toBe(true);
    expect(verify(header, { now: new Date((T - 300) * 1000) }).ok).toBe(true);
    expect(verify(header, { now: new Date((T + 301) * 1000) })).toEqual({ ok: false, problem: "outside_tolerance" });
    expect(verify(header, { now: new Date((T - 301) * 1000) })).toEqual({ ok: false, problem: "outside_tolerance" });
    expect(verify(header, { now: new Date((T + 86_400) * 1000) })).toEqual({ ok: false, problem: "outside_tolerance" });
  });

  it("ignores extra v0 entries and unknown schemes, in any position", () => {
    const good = sign(BODY, SECRET, T);
    const v0 = "a".repeat(64);
    expect(verify(`t=${T},v1=${good},v0=${v0}`).ok).toBe(true);
    expect(verify(`v0=${v0},t=${T},v1=${good}`).ok).toBe(true);
    expect(verify(`t=${T},v2=${v0},v1=${good}`).ok).toBe(true);
    // A correct signature under v0 is not a v1: no v1, refused.
    expect(verify(`t=${T},v0=${good}`)).toEqual({ ok: false, problem: "no_v1" });
  });

  it("accepts any one of several v1 values (a secret being rolled), first or last", () => {
    const good = sign(BODY, SECRET, T);
    const stale = sign(BODY, OTHER_SECRET, T);
    expect(verify(`t=${T},v1=${stale},v1=${good}`).ok).toBe(true);
    expect(verify(`t=${T},v1=${good},v1=${stale}`).ok).toBe(true);
    expect(verify(`t=${T},v1=${stale},v1=${stale}`)).toEqual({ ok: false, problem: "mismatch" });
  });

  it("refuses a missing or empty header", () => {
    expect(verify(null)).toEqual({ ok: false, problem: "no_header" });
    expect(verify(undefined)).toEqual({ ok: false, problem: "no_header" });
    expect(verify("   ")).toEqual({ ok: false, problem: "no_header" });
  });

  it("refuses malformed headers: no t, two t, a non-numeric t, a bare token, an oversized header", () => {
    const good = sign(BODY, SECRET, T);
    expect(verify(`v1=${good}`)).toEqual({ ok: false, problem: "malformed_header" });
    expect(verify(`t=${T},t=${T},v1=${good}`)).toEqual({ ok: false, problem: "malformed_header" });
    expect(verify(`t=abc,v1=${good}`)).toEqual({ ok: false, problem: "malformed_header" });
    expect(verify(`t=-${T},v1=${good}`)).toEqual({ ok: false, problem: "malformed_header" });
    expect(verify(`garbage`)).toEqual({ ok: false, problem: "malformed_header" });
    expect(verify(`t=${T},v1=${good},`)).toEqual({ ok: false, problem: "malformed_header" });
    expect(verify(`t=${T},v1=${good},v0=${"a".repeat(5000)}`)).toEqual({ ok: false, problem: "malformed_header" });
  });

  it("refuses a v1 that is not 64 lowercase hex characters, never comparing it", () => {
    const good = sign(BODY, SECRET, T);
    expect(verify(`t=${T},v1=${good.slice(0, 63)}`)).toEqual({ ok: false, problem: "no_v1" });
    expect(verify(`t=${T},v1=${good.toUpperCase()}`)).toEqual({ ok: false, problem: "no_v1" });
    expect(verify(`t=${T},v1=`)).toEqual({ ok: false, problem: "no_v1" });
  });

  it("refuses without a usable secret, before reading the header", () => {
    const header = `t=${T},v1=${sign(BODY, SECRET, T)}`;
    expect(verify(header, { secret: null })).toEqual({ ok: false, problem: "no_secret" });
    expect(verify(header, { secret: "" })).toEqual({ ok: false, problem: "no_secret" });
    expect(verify(header, { secret: "whsec_" })).toEqual({ ok: false, problem: "no_secret" });
    expect(verify(header, { secret: "sk_test_not_a_signing_secret" })).toEqual({ ok: false, problem: "no_secret" });
  });

  it("a refusal names the problem only: no secret, body or signature rides on it", () => {
    const result = verify(`t=${T},v1=${sign(BODY, OTHER_SECRET, T)}`);
    const text = JSON.stringify(result);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain("evt_test_1");
    expect(Object.keys(result).sort()).toEqual(["ok", "problem"]);
  });
});

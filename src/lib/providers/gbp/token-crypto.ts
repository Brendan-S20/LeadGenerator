import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { GbpError } from "./errors";

/**
 * Refresh tokens at rest (issue #64, `gbp_connections.refresh_token_enc`).
 *
 * UNUSED for Google since the manager model (finding 4 on PR #147): no
 * connection stores a Google token, 0051 holds `refresh_token_enc` null, and
 * `owner-token-guard.test.ts` fails if an application file calls these. Do
 * not set `GBP_TOKEN_ENCRYPTION_KEY`. The cipher itself is shared: the Meta
 * adapter's `token-seal.ts` (issue #179) calls `encryptToken` and
 * `decryptToken` under its own key for Page tokens.
 *
 * AES-256-GCM with a 32-byte key from `GBP_TOKEN_ENCRYPTION_KEY`, given as 64
 * hex characters or as base64 of 32 bytes. The key lives in Vercel, never in
 * the database or the repo. The stored form is version byte, 12-byte IV,
 * 16-byte tag, then the ciphertext, so a later key rotation can add version 2
 * without guessing which rows are which.
 */

const VERSION = 1;
const IV_BYTES = 12;
const TAG_BYTES = 16;

export const GBP_TOKEN_KEY_ENV = "GBP_TOKEN_ENCRYPTION_KEY";

export function readTokenKey(env: Readonly<Record<string, string | undefined>> = process.env): Buffer {
  const raw = (env[GBP_TOKEN_KEY_ENV] ?? "").trim();
  let key: Buffer | null = null;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) key = Buffer.from(raw, "hex");
  else if (/^[A-Za-z0-9+/_-]{43,44}={0,1}$/.test(raw)) {
    const decoded = Buffer.from(raw.replace(/-/g, "+").replace(/_/g, "/"), "base64");
    if (decoded.length === 32) key = decoded;
  }
  if (!key) throw new GbpError("crypto", `${GBP_TOKEN_KEY_ENV} must be 32 bytes, as 64 hex characters or base64`);
  return key;
}

export function encryptToken(plaintext: string, key: Buffer): Buffer {
  if (key.length !== 32) throw new GbpError("crypto", "token key must be 32 bytes");
  if (plaintext.length === 0) throw new GbpError("crypto", "refusing to encrypt an empty token");
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return Buffer.concat([Buffer.from([VERSION]), iv, cipher.getAuthTag(), body]);
}

export function decryptToken(stored: Buffer, key: Buffer): string {
  if (key.length !== 32) throw new GbpError("crypto", "token key must be 32 bytes");
  if (stored.length <= 1 + IV_BYTES + TAG_BYTES || stored[0] !== VERSION) {
    throw new GbpError("crypto", "stored token is not a version 1 ciphertext");
  }
  const iv = stored.subarray(1, 1 + IV_BYTES);
  const tag = stored.subarray(1 + IV_BYTES, 1 + IV_BYTES + TAG_BYTES);
  const body = stored.subarray(1 + IV_BYTES + TAG_BYTES);
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
  } catch {
    throw new GbpError("crypto", "stored token did not open with this key");
  }
}

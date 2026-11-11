import { decryptToken, encryptToken } from "../gbp/token-crypto";
import { MetaError } from "./errors";

/**
 * Page tokens at rest (issue #179, `social_connections.page_token_enc`): the
 * same AES-256-GCM cipher and stored form as the Business Profile adapter's
 * `token-crypto.ts`, under its own key, `SOCIAL_TOKEN_ENCRYPTION_KEY`, given
 * as 64 hex characters or base64 of 32 bytes. The key lives in Vercel, never
 * in the database or the repo. A row is read only by the service role, and
 * the ciphertext is opened only inside `src/app/_lib/social`, on the server,
 * for a call to Meta; it never reaches a view, a session or a log.
 */

export const SOCIAL_TOKEN_KEY_ENV = "SOCIAL_TOKEN_ENCRYPTION_KEY";

/** Null when the key is unset (the feature is unavailable); throws when it is set but malformed. */
export function readSocialTokenKey(env: Readonly<Record<string, string | undefined>> = process.env): Buffer | null {
  const raw = (env[SOCIAL_TOKEN_KEY_ENV] ?? "").trim();
  if (!raw) return null;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, "hex");
  if (/^[A-Za-z0-9+/_-]{43,44}={0,1}$/.test(raw)) {
    const decoded = Buffer.from(raw.replace(/-/g, "+").replace(/_/g, "/"), "base64");
    if (decoded.length === 32) return decoded;
  }
  throw new MetaError("crypto", `${SOCIAL_TOKEN_KEY_ENV} must be 32 bytes, as 64 hex characters or base64`);
}

export function sealPageToken(pageToken: string, key: Buffer): Buffer {
  try {
    return encryptToken(pageToken, key);
  } catch (err) {
    throw new MetaError("crypto", err instanceof Error ? err.message : "could not seal the Page token");
  }
}

export function openPageToken(stored: Uint8Array, key: Buffer): string {
  try {
    return decryptToken(Buffer.from(stored), key);
  } catch (err) {
    throw new MetaError("crypto", err instanceof Error ? err.message : "stored Page token did not open");
  }
}

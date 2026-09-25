import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { mintPhotoLinkToken, photoLinkDigest, photoLinkExpiry, PHOTO_LINK_TOKEN_BYTES, PHOTO_LINK_TTL_DAYS } from "./token";

// ADR-0019 decision 1: 16 random bytes, 22 base64url characters, only the
// SHA-256 stored, 14 days.

describe("the photo link token", () => {
  it("is 16 random bytes as 22 base64url characters, and the stored value is its SHA-256", () => {
    const { token, sha256 } = mintPhotoLinkToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(Buffer.from(token, "base64url")).toHaveLength(PHOTO_LINK_TOKEN_BYTES);
    expect(sha256).toBe(createHash("sha256").update(token).digest("hex"));
    expect(sha256).not.toContain(token);
  });

  it("never repeats across mints", () => {
    const seen = new Set(Array.from({ length: 500 }, () => mintPhotoLinkToken().token));
    expect(seen.size).toBe(500);
  });

  it("refuses a random source that returns the wrong length", () => {
    expect(() => mintPhotoLinkToken(() => new Uint8Array(8))).toThrow();
  });

  it("digests only the minted shape; anything else is null and never reaches a lookup", () => {
    const { token, sha256 } = mintPhotoLinkToken();
    expect(photoLinkDigest(token)).toBe(sha256);
    for (const bad of ["", "short", `${token}x`, token.slice(1), `${token.slice(0, 21)}=`, `${token.slice(0, 21)}/`, " ".repeat(22), "../../../../etc/passwd"]) {
      expect(photoLinkDigest(bad), JSON.stringify(bad)).toBeNull();
    }
  });

  it("expires 14 days after minting", () => {
    const from = new Date("2026-09-25T12:00:00.000Z");
    expect(PHOTO_LINK_TTL_DAYS).toBe(14);
    expect(photoLinkExpiry(from).toISOString()).toBe("2026-10-09T12:00:00.000Z");
  });
});

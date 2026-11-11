/**
 * Issue #179: connecting a Facebook Page and its Instagram professional
 * account, and later posting to them and to the Business Profile. Off unless
 * SOCIAL_POSTING_LIVE is exactly `true`. No env file in the repo sets it, so
 * it is false in production and by default; flipping it is Brendan's call
 * after migration 0058 is approved and applied, Meta's App Review grants the
 * four reviewed permissions, and the /account/social screens are
 * screenshot-proven (ADR-0056).
 *
 * While off: /account/social answers 404, the callback route refuses before
 * it reads anything, the connect action redirects home without a read, and
 * no Business Profile post is written (GBP_ENABLED stays false besides).
 * Disconnect is not behind this flag: a business taking access back never
 * waits on one (the INV-5 rule for disconnects).
 *
 * Its own module, not `launch-flags.ts`, so the flag can be read by server
 * code without that module's render imports.
 */
export const SOCIAL_POSTING_LIVE_ENV = "SOCIAL_POSTING_LIVE";

export function socialPostingLive(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env[SOCIAL_POSTING_LIVE_ENV] === "true";
}

/**
 * Issue #174: the shop, starting with Stripe Connect onboarding. Off unless
 * SHOP_ENABLED is exactly `true`. No env file in the repo sets it; flipping
 * it is Brendan's call after migration 0055 is approved and applied and a
 * test-mode business has connected a Stripe test account (ADR-0051).
 *
 * While off: /account renders no Connect section and no button, /ops shows
 * one line, and the connect action refuses before it reads anything. The
 * Connect webhook still verifies every delivery and still applies a signed
 * deauthorization, because a business leaving must never wait on a flag
 * (the INV-5 rule for disconnects).
 */
export const SHOP_ENABLED_ENV = "SHOP_ENABLED";

export function shopEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env[SHOP_ENABLED_ENV] === "true";
}

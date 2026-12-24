import { createHmac } from "node:crypto";
import { magicLinkSecret } from "@/app/_lib/accounts/magic-link";
import type { Fingerprint } from "@/lib/providers/gbp";

/**
 * The key behind a drift change's `seen` (issue #64): HMAC-SHA256 under
 * `ACCOUNT_MAGIC_LINK_SECRET`, the signing secret /account already needs, with
 * its own purpose label so a `seen` is never a sign-in signature. Rotating that
 * secret only makes open and dismissed differences be asked about afresh.
 *
 * Null when the secret is unset or short: the callers then open no item and
 * make no hash at all. The secret is never logged or put in an error.
 */

const LABEL = "customerready.gbp-drift-seen.v1\n";

export function gbpSeenFingerprint(env: Readonly<Record<string, string | undefined>> = process.env): Fingerprint | null {
  const secret = magicLinkSecret({ ...env });
  if (!secret) return null;
  return (payload) => createHmac("sha256", secret).update(LABEL).update(payload).digest("hex");
}

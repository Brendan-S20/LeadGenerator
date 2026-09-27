import { providers } from "@/lib/providers";
import { loadProspect } from "@/app/_lib/sites/store";
import { emptySubscription, loadSubscription, saveSubscription } from "@/app/_lib/billing/store";
import { assertTransition } from "@/app/_lib/billing/state";
import { ensureBillingAndEmailProviders } from "@/app/_lib/billing/bootstrap";
import { getOrCreateAccount, normalizeEmail } from "./store";
import { mintMagicLinkToken, MAGIC_LINK_TTL_SECONDS } from "./magic-link";
import { claimHeadline } from "./copy";

/**
 * Orchestrates claim step 1 and 2: attaching an account to a tenant's
 * subscription record, and mailing a magic link through
 * `providers().email!` (the "magic_link" template,
 * `src/lib/providers/email/templates.ts`). This is the one place that ties
 * `sites/store.ts` (the record gate, ADR-0012), `billing/store.ts` (the
 * subscription/tenant record) and `accounts/store.ts` (the account)
 * together.
 */

export type RequestMagicLinkResult =
  | { ok: true; email: string }
  | { ok: false; reason: "unknown_slug" | "invalid_email" | "email_mismatch" };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface RequestMagicLinkOptions {
  /** Origin the link is built against, e.g. "https://app.customerready.app" or
   * "http://localhost:3000" in dev. Callers pass the request's own origin so
   * a link mailed from a local dev server never points at production. */
  origin: string;
  now?: Date;
}

export async function requestMagicLink(
  slug: string,
  rawEmail: string,
  opts: RequestMagicLinkOptions,
): Promise<RequestMagicLinkResult> {
  const email = normalizeEmail(rawEmail);
  if (!EMAIL_RE.test(email)) return { ok: false, reason: "invalid_email" };

  const prospect = await loadProspect(slug);
  if (!prospect) return { ok: false, reason: "unknown_slug" };

  const subscription = await loadSubscription(slug);
  if (subscription.ownerEmail && subscription.ownerEmail !== email) {
    return { ok: false, reason: "email_mismatch" };
  }

  const account = await getOrCreateAccount(email);

  if (subscription.state === "none") {
    assertTransition("none", "claimed");
    const next = { ...emptySubscription(slug), state: "claimed" as const };
    next.ownerEmail = email;
    next.accountId = account.id;
    next.claimedAt = (opts.now ?? new Date()).toISOString();
    await saveSubscription(next);
  } else if (!subscription.ownerEmail) {
    // Guarded elsewhere from ever happening (state != "none" implies claimed
    // already stamped ownerEmail), kept as a defensive backfill rather than
    // an assertion, since a hand-edited record should not crash a sign-in.
    subscription.ownerEmail = email;
    subscription.accountId = account.id;
    await saveSubscription(subscription);
  }

  const now = opts.now ?? new Date();
  const token = await mintMagicLinkToken(email, slug, { now });
  const link = `${opts.origin}/account/verify?token=${encodeURIComponent(token)}`;

  ensureBillingAndEmailProviders();
  await providers().email!.send({
    to: email,
    template: "magic_link",
    data: { linkUrl: link, expiresAt: new Date(now.getTime() + MAGIC_LINK_TTL_SECONDS * 1000) },
  });

  return { ok: true, email };
}

export { claimHeadline };

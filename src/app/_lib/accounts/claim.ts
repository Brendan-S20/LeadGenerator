import { loadSubscription } from "@/app/_lib/billing/store";
import { saleHoldOf, type SaleHold } from "@/app/_lib/billing/sale-hold";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import { checkClaimAccess } from "./claim-access";
import { customerEmailSender, sendCustomerEmail, type CustomerEmailSender } from "./customer-email";
import { buildMagicLinkMessage } from "./magic-link-email";
import type { MagicLinkUseStore } from "./magic-link-use";
import { normalizeEmail } from "./store";
import { takeSlots, type ThrottleRule } from "./throttle";
import { claimHeadline } from "./copy";
import { callablePhone } from "./phone-gate";

/**
 * Claim step 1: mail a magic link for a tenant, and nothing else. Security
 * review 2026-09-28, H1.
 *
 *   - Gated by the preview share token (`checkClaimAccess`), the same check
 *     the preview host makes. A bad or missing token and an unknown slug are
 *     the same `unknown_slug`, so the action's answer is the page's 404.
 *   - Persists nothing about the claimant: no account row, no owner email, no
 *     state change. The owner is written by `/account/verify` once the link
 *     has been followed (`claim-owner.ts`), conditional on it still being
 *     null. A stranger who types an address here can no longer lock the real
 *     owner out; they can only mail a link to an inbox they name.
 *   - Throttled per slug and per address (`MAGIC_LINK_THROTTLE`), on the
 *     existing insert-if-absent store, so the form cannot be used to flood
 *     an inbox or hammer one prospect.
 *   - Sent through `customerEmailSender` (`transactionalEmailFromEnv`), never
 *     a registry fake: `email_unavailable` when this deployment cannot send.
 */

export type RequestMagicLinkResult =
  | { ok: true; email: string }
  | { ok: false; reason: "unknown_slug" | "invalid_email" | "email_mismatch" | "email_unavailable" | "no_phone" }
  /** When the spent window turns over, so the form can say when to try again (issue #103). */
  | { ok: false; reason: "rate_limited"; retryAfterSeconds?: number };

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const EMAIL_MAX = 254;

/** Links per hour. Per slug covers the prospect, per address covers the inbox. */
export const MAGIC_LINKS_PER_SLUG_PER_HOUR = 5;
export const MAGIC_LINKS_PER_EMAIL_PER_HOUR = 5;

export function magicLinkThrottle(slug: string, email: string): readonly ThrottleRule[] {
  return [
    { key: `magic-link:slug:${slug}`, limit: MAGIC_LINKS_PER_SLUG_PER_HOUR, windowSeconds: 3600 },
    { key: `magic-link:email:${email}`, limit: MAGIC_LINKS_PER_EMAIL_PER_HOUR, windowSeconds: 3600 },
  ];
}

export interface RequestMagicLinkOptions {
  /** Origin the link is built against, from `originFromHeaders` (which pins
   * it to the control host set). */
  origin: string;
  /** The preview share token the claim link carried (`k`). */
  previewToken: string | null | undefined;
  now?: Date;
  /** Defaults to `customerEmailSender()`. Null refuses `email_unavailable`. */
  sender?: CustomerEmailSender | null;
  /** Defaults to the backend's throttle store. */
  throttleStore?: MagicLinkUseStore | null;
  /** PB1's sale hold. Defaults to `saleHoldOf`, which reads the served site. */
  saleHold?: (slug: string) => Promise<SaleHold>;
}

export async function requestMagicLink(
  slug: string,
  rawEmail: string,
  opts: RequestMagicLinkOptions,
): Promise<RequestMagicLinkResult> {
  // SG1 (docs/03 INV-10, sprint kk): nobody claims a made-up sample. First,
  // before the gate reads anything; sample slugs are public, so throwing here
  // tells a prober nothing the gallery does not.
  refuseSampleTenant(slug, "claim");
  const now = opts.now ?? new Date();

  // The gate first, before anything about the input is looked at, so every
  // refusal a stranger can provoke is the same one.
  const access = await checkClaimAccess(slug, opts.previewToken, { now });
  if (!access.ok) return { ok: false, reason: "unknown_slug" };
  // PB1: a held tenant (every professional_b2b tenant, or one whose pack
  // cannot be shown) gets the gate's one refusal, the same 404, and no link.
  if ((await (opts.saleHold ?? saleHoldOf)(slug)).held) return { ok: false, reason: "unknown_slug" };
  // Issue #54: a call-only site with no phone cannot be claimed. After the
  // gate, so only a holder of the link learns why, and before any email.
  if (callablePhone(access.prospect.facts) === null) return { ok: false, reason: "no_phone" };

  const email = normalizeEmail(rawEmail);
  if (email.length > EMAIL_MAX || !EMAIL_RE.test(email)) return { ok: false, reason: "invalid_email" };

  const subscription = await loadSubscription(slug);
  if (subscription.ownerEmail && subscription.ownerEmail !== email) {
    return { ok: false, reason: "email_mismatch" };
  }

  const sender = opts.sender === undefined ? customerEmailSender() : opts.sender;
  if (!sender) return { ok: false, reason: "email_unavailable" };

  const throttle = await takeSlots(magicLinkThrottle(slug, email), {
    now,
    ...(opts.throttleStore !== undefined ? { store: opts.throttleStore } : {}),
  });
  if (!throttle.ok) {
    return { ok: false, reason: "rate_limited", ...(throttle.retryAfterSeconds !== undefined ? { retryAfterSeconds: throttle.retryAfterSeconds } : {}) };
  }

  // The approved magic_link wording (INV-28 ruling 2026-09-27 item 4), with
  // the business name from the prospect's confirmed facts.
  const message = await buildMagicLinkMessage({
    email,
    slug,
    businessName: access.prospect.facts.displayName,
    origin: opts.origin,
    now,
  });

  const sent = await sendCustomerEmail(slug, message, sender);
  if (!sent.ok) return { ok: false, reason: sent.reason };
  return { ok: true, email };
}

export { claimHeadline };

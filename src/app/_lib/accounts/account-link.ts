import { saleHoldOf, type SaleHold } from "@/app/_lib/billing/sale-hold";
import { subscriptionsByOwnerEmail } from "@/app/_lib/billing/store";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import { loadProspect } from "@/app/_lib/sites/store";
import { EMAIL_MAX, EMAIL_RE } from "./claim";
import { customerEmailSender, sendCustomerEmail, type CustomerEmailSender } from "./customer-email";
import { buildMagicLinkMessage } from "./magic-link-email";
import type { MagicLinkUseStore } from "./magic-link-use";
import { normalizeEmail } from "./store";
import { takeSlots, type ThrottleRule } from "./throttle";

/**
 * Issue #85: a returning owner asks for a sign-in link on the signed-out
 * /account page, with no claim link in hand. The address is the only input.
 *
 *   - Serves only sites that already have an owner: every subscription whose
 *     `owner_email` is this address (`subscriptionsByOwnerEmail`). It never
 *     writes an owner; `/account/verify`'s `claimOwnerIfUnowned` is still the
 *     one place that does, and its owner check is unchanged.
 *   - Mails the approved `magic_link` (INV-28 ruling 2026-09-27, version 2)
 *     to that same stored address, one per owned site, skipping a sample
 *     (SG1) and a held site (PB1). The link is the claim flow's link: 15
 *     minutes, single use, verified at `/account/verify`.
 *   - Throttled per client and per address before anything is read.
 *   - Says nothing. It returns no verdict, so the caller has nothing to show
 *     but `accountLinkSentLine()`, whatever the address, the throttle, the
 *     sender or the number of sites. The action runs this after the response
 *     is sent (`after()`), so the timing says nothing either.
 */

/** Per address covers the inbox, per client covers a prober. */
export const ACCOUNT_LINKS_PER_EMAIL_PER_HOUR = 3;
/**
 * Compliance condition on issue #85: the daily cap per address matches L8's
 * operator resend, 3 per account per 24 hours, so a stranger cannot fill an
 * owner's inbox from the shared transactional account. A fixed 24-hour
 * window on the throttle store, so at most 6 across a window boundary.
 */
export const ACCOUNT_LINKS_PER_EMAIL_PER_DAY = 3;
export const ACCOUNT_LINKS_PER_IP_PER_HOUR = 10;

export function accountLinkThrottle(ip: string, email: string | null): readonly ThrottleRule[] {
  const rules: ThrottleRule[] = [{ key: `account-link:ip:${ip}`, limit: ACCOUNT_LINKS_PER_IP_PER_HOUR, windowSeconds: 3600 }];
  if (email !== null) {
    rules.push({ key: `account-link:email:${email}`, limit: ACCOUNT_LINKS_PER_EMAIL_PER_HOUR, windowSeconds: 3600 });
    rules.push({ key: `account-link:email-day:${email}`, limit: ACCOUNT_LINKS_PER_EMAIL_PER_DAY, windowSeconds: 86400 });
  }
  return rules;
}

export interface RequestAccountLinksOptions {
  /** Origin the links are built against, from `originFromHeaders`. */
  readonly origin: string;
  /** The client's address, for the per-client throttle. */
  readonly ip: string;
  readonly now?: Date;
  /** Defaults to `customerEmailSender()`. Null sends nothing. */
  readonly sender?: CustomerEmailSender | null;
  /** Defaults to the backend's throttle store. */
  readonly throttleStore?: MagicLinkUseStore | null;
  /** Defaults to `subscriptionsByOwnerEmail`. */
  readonly ownedSlugs?: (email: string) => Promise<string[]>;
  /** The confirmed facts the name and the sample flag come from. Defaults to the prospect store. */
  readonly facts?: (slug: string) => Promise<{ readonly displayName: string; readonly sample?: boolean } | null>;
  /** PB1's sale hold. Defaults to `saleHoldOf`. */
  readonly saleHold?: (slug: string) => Promise<SaleHold>;
}

/** The slugs a link was sent for. For tests and nothing else: no caller shows it. */
export async function requestAccountLinks(rawEmail: string, opts: RequestAccountLinksOptions): Promise<string[]> {
  const now = opts.now ?? new Date();
  const normalized = normalizeEmail(rawEmail);
  const email = normalized.length <= EMAIL_MAX && EMAIL_RE.test(normalized) ? normalized : null;

  // The client's slot is taken even for an address that is not one, so a
  // prober pays for every guess.
  const throttle = await takeSlots(accountLinkThrottle(opts.ip, email), {
    now,
    ...(opts.throttleStore !== undefined ? { store: opts.throttleStore } : {}),
  });
  if (!throttle.ok || email === null) return [];

  const sender = opts.sender === undefined ? customerEmailSender() : opts.sender;
  if (!sender) return [];

  const sent: string[] = [];
  for (const slug of await (opts.ownedSlugs ?? subscriptionsByOwnerEmail)(email)) {
    try {
      // SG1 by slug and by the record's own flag (compliance condition, #85).
      const facts = await (opts.facts ?? defaultFacts)(slug);
      refuseSampleTenant(slug, "transactional_email", facts);
      if (!facts?.displayName) continue;
      if ((await (opts.saleHold ?? saleHoldOf)(slug)).held) continue;
      const message = await buildMagicLinkMessage({ email, slug, businessName: facts.displayName, origin: opts.origin, now });
      if ((await sendCustomerEmail(slug, message, sender)).ok) sent.push(slug);
    } catch {
      // A sample, a missing secret or a failed send skips this site only.
      // Nothing about the address or the link is logged.
    }
  }
  return sent;
}

async function defaultFacts(slug: string): Promise<{ readonly displayName: string; readonly sample?: boolean } | null> {
  return (await loadProspect(slug))?.facts ?? null;
}

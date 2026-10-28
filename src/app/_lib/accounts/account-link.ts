import { loadProspect } from "@/app/_lib/sites/store";
import { loadSubscription, subscriptionSlugsByOwnerEmail } from "@/app/_lib/billing/store";
import { saleHoldOf, type SaleHold } from "@/app/_lib/billing/sale-hold";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import { SampleRecordRefusal } from "@/lib/schemas/sample";
import { EMAIL_MAX, EMAIL_RE } from "./claim";
import { customerEmailSender, sendCustomerEmail, type CustomerEmailSender } from "./customer-email";
import { buildMagicLinkMessage } from "./magic-link-email";
import type { MagicLinkUseStore } from "./magic-link-use";
import { normalizeEmail } from "./store";
import { takeSlots, type ThrottleRule } from "./throttle";

/**
 * Issue #85: a returning owner asks for a sign-in link on /account by email,
 * with no claim link in hand.
 *
 *   - Serves only a site that already has an owner, and only to that owner's
 *     own address: the lookup is `owner_email` equal to the typed address,
 *     and each link goes to that address. It writes no owner; only
 *     `/account/verify` does (`claimOwnerIfUnowned`), and its owner check is
 *     unchanged.
 *   - Sends the approved `magic_link` through `buildMagicLinkMessage`, the
 *     same as the claim flow and the console's resend: 15 minutes, single
 *     use through `magic_link_uses`, one link per owned site.
 *   - Skips a sample (`refuseSampleTenant`, SG1) and a held tenant
 *     (`saleHoldOf`, PB1), the same as claim step 1.
 *   - Throttled per client address and per typed address, in their own
 *     namespaces (`account-link:ip:`, `account-link:email:`, and a daily
 *     cap per address, `account-link:email-day:`).
 *   - The page shows one reply whatever happens here (`accountLinkReplyLine`),
 *     and the action runs this after the response is sent, so neither the
 *     words, the status, the redirect nor the timing says whether an address
 *     owns a site. The outcome below is for tests and is never shown.
 */

/** Requests per hour per client address, and per typed address. */
export const ACCOUNT_LINKS_PER_IP_PER_HOUR = 10;
export const ACCOUNT_LINKS_PER_EMAIL_PER_HOUR = 3;
/**
 * Requests per day per typed address (compliance condition 1, 2026-10-28):
 * a stranger who knows an owner's address cannot have more than this many
 * unrequested sign-in emails sent to them in a day.
 */
export const ACCOUNT_LINKS_PER_EMAIL_PER_DAY = 6;

export function accountLinkIpThrottle(client: string): ThrottleRule {
  return { key: `account-link:ip:${client}`, limit: ACCOUNT_LINKS_PER_IP_PER_HOUR, windowSeconds: 3600 };
}

export function accountLinkEmailThrottle(email: string): readonly ThrottleRule[] {
  return [
    { key: `account-link:email:${email}`, limit: ACCOUNT_LINKS_PER_EMAIL_PER_HOUR, windowSeconds: 3600 },
    { key: `account-link:email-day:${email}`, limit: ACCOUNT_LINKS_PER_EMAIL_PER_DAY, windowSeconds: 86400 },
  ];
}

export type AccountLinkOutcome =
  | { kind: "done"; sent: readonly string[] }
  | { kind: "invalid_email" | "rate_limited" | "email_unavailable"; sent: readonly [] };

export interface AccountLinkOptions {
  /** Origin the link is built against, from `originFromHeaders`. */
  origin: string;
  /** The client's address, the IP throttle's key. */
  client: string;
  now?: Date;
  /** Defaults to `customerEmailSender()`. Null sends nothing. */
  sender?: CustomerEmailSender | null;
  /** Defaults to the backend's throttle store. */
  throttleStore?: MagicLinkUseStore | null;
  /** Defaults to `subscriptionSlugsByOwnerEmail`. */
  ownedSlugs?: (email: string) => Promise<string[]>;
  /** Defaults to `saleHoldOf`. */
  saleHold?: (slug: string) => Promise<SaleHold>;
}

export async function requestAccountLinks(rawEmail: string, opts: AccountLinkOptions): Promise<AccountLinkOutcome> {
  const now = opts.now ?? new Date();
  const throttle = { now, ...(opts.throttleStore !== undefined ? { store: opts.throttleStore } : {}) };

  // The client's slot first, for every request, so a run of made-up
  // addresses from one place spends the same budget as real ones.
  if (!(await takeSlots([accountLinkIpThrottle(opts.client)], throttle)).ok) return { kind: "rate_limited", sent: [] };

  const email = normalizeEmail(rawEmail);
  if (email.length > EMAIL_MAX || !EMAIL_RE.test(email)) return { kind: "invalid_email", sent: [] };
  if (!(await takeSlots(accountLinkEmailThrottle(email), throttle)).ok) return { kind: "rate_limited", sent: [] };

  const sender = opts.sender === undefined ? customerEmailSender() : opts.sender;
  if (!sender) return { kind: "email_unavailable", sent: [] };

  const sent: string[] = [];
  for (const slug of await (opts.ownedSlugs ?? subscriptionSlugsByOwnerEmail)(email)) {
    try {
      if (await sendOne(slug, email, sender, opts, now)) sent.push(slug);
    } catch (err) {
      // One site's failure never stops the others. Never the address or the link.
      console.error(`[account-link] send failed: ${err instanceof Error ? err.name : "error"}`);
    }
  }
  return { kind: "done", sent };
}

async function sendOne(slug: string, email: string, sender: CustomerEmailSender, opts: AccountLinkOptions, now: Date): Promise<boolean> {
  if (isSample(slug)) return false;
  // The lookup already matched; the record is read again so a link only ever
  // goes to the owner the site names right now.
  if (normalizeEmail((await loadSubscription(slug)).ownerEmail ?? "") !== email) return false;
  if ((await (opts.saleHold ?? saleHoldOf)(slug)).held) return false;
  const prospect = await loadProspect(slug);
  if (!prospect || isSample(slug, prospect.facts)) return false;
  const message = await buildMagicLinkMessage({ email, slug, businessName: prospect.facts.displayName, origin: opts.origin, now });
  return (await sendCustomerEmail(slug, message, sender)).ok;
}

function isSample(slug: string, facts?: { readonly sample?: boolean }): boolean {
  try {
    refuseSampleTenant(slug, "claim", facts);
    return false;
  } catch (err) {
    if (err instanceof SampleRecordRefusal) return true;
    throw err;
  }
}

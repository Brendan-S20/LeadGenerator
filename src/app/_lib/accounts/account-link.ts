import { subscriptionSlugsOwnedBy } from "@/app/_lib/billing/store";
import { saleHoldOf, type SaleHold } from "@/app/_lib/billing/sale-hold";
import { storeTenantFacts } from "@/app/_lib/photos/wiring";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import { SampleRecordRefusal } from "@/lib/schemas/sample";
import { EMAIL_MAX, EMAIL_RE } from "./claim";
import { customerEmailSender, sendCustomerEmail, type CustomerEmailSender } from "./customer-email";
import { buildMagicLinkMessage } from "./magic-link-email";
import type { MagicLinkUseStore } from "./magic-link-use";
import { normalizeEmail } from "./store";
import { takeSlots, type ThrottleRule } from "./throttle";

/**
 * Issue #85: a returning owner asks for a sign-in link on the signed-out
 * `/account`, with no claim link in hand.
 *
 *   - Serves only sites that already have an owner: it looks up the slugs
 *     whose stored `owner_email` is this address and mails the approved
 *     `magic_link` for each, to that address and no other. It never writes
 *     an owner (only `/account/verify`'s `claimOwnerIfUnowned` does), so an
 *     address that owns nothing gets nothing, and a stranger can only mail a
 *     link to the inbox that already owns the site.
 *   - The visitor's answer never depends on ownership: the action shows one
 *     line for every address it admits and runs the lookup and send after
 *     the response (`after()`), so neither the words, the redirect nor the
 *     time taken says whether the address owns a site or how many.
 *   - Throttled per client and per address (`accountLinkThrottle`), on the
 *     same insert-if-absent store as the claim form. Over either limit,
 *     nothing is looked up or sent. The throttle is decided before the
 *     response (`admitAccountLink`) so a throttled visitor is told when to
 *     try again (issue #103) instead of a success line. The throttle counts
 *     requests, not owners, so that answer says nothing about ownership.
 *   - Samples and held sites are skipped (SG1, PB1), as the claim form
 *     refuses them. The link itself is unchanged: 15 minutes, single use
 *     through `magic_link_uses`, and `/account/verify` still checks the owner.
 *
 * The outcome it returns is for tests and the server log, never the visitor.
 */

/** Requests per hour. Per address covers the inbox (the claim form's 5, issue #103), per client covers a prober. */
export const ACCOUNT_LINKS_PER_EMAIL_PER_HOUR = 5;
export const ACCOUNT_LINKS_PER_CLIENT_PER_HOUR = 10;

export function accountLinkThrottle(client: string, email: string): readonly ThrottleRule[] {
  return [
    { key: `account-link:ip:${client}`, limit: ACCOUNT_LINKS_PER_CLIENT_PER_HOUR, windowSeconds: 3600 },
    { key: `account-link:email:${email}`, limit: ACCOUNT_LINKS_PER_EMAIL_PER_HOUR, windowSeconds: 3600 },
  ];
}

export type AccountLinkOutcome =
  | { readonly kind: "invalid_email" | "email_unavailable" }
  /** When the spent window turns over, for the try-again line. */
  | { readonly kind: "rate_limited"; readonly retryAfterSeconds?: number }
  | { readonly kind: "done"; readonly sent: readonly string[] };

/** The verdict before the response: refused by name, or admitted with the lookup and send still to run. */
export type AccountLinkAdmission =
  | { readonly kind: "invalid_email" }
  | { readonly kind: "rate_limited"; readonly retryAfterSeconds?: number }
  | { readonly kind: "admitted"; readonly run: () => Promise<AccountLinkOutcome> };

export interface AccountLinkOptions {
  /** From `originFromHeaders`, which pins it to the control host set. */
  readonly origin: string;
  /** The client address the throttle keys on, from the request's headers. */
  readonly client: string;
  readonly now?: Date;
  /** Defaults to `customerEmailSender()`. Null sends nothing. */
  readonly sender?: CustomerEmailSender | null;
  /** Defaults to the backend's throttle store. */
  readonly throttleStore?: MagicLinkUseStore | null;
  /** Defaults to `subscriptionSlugsOwnedBy`. */
  readonly ownedSlugs?: (email: string) => Promise<readonly string[]>;
  /** Defaults to `saleHoldOf`. */
  readonly saleHold?: (slug: string) => Promise<SaleHold>;
  /** From confirmed facts, never typed. Defaults to the tenant store's. */
  readonly businessName?: (slug: string) => Promise<string | null>;
}

/** The address check and the throttle, which take a slot. Nothing is looked up or sent until `run` is called. */
export async function admitAccountLink(rawEmail: string, opts: AccountLinkOptions): Promise<AccountLinkAdmission> {
  const now = opts.now ?? new Date();
  const email = normalizeEmail(rawEmail);
  if (email.length > EMAIL_MAX || !EMAIL_RE.test(email)) return { kind: "invalid_email" };

  const throttle = await takeSlots(accountLinkThrottle(opts.client, email), {
    now,
    ...(opts.throttleStore !== undefined ? { store: opts.throttleStore } : {}),
  });
  if (!throttle.ok) {
    return { kind: "rate_limited", ...(throttle.retryAfterSeconds !== undefined ? { retryAfterSeconds: throttle.retryAfterSeconds } : {}) };
  }
  return { kind: "admitted", run: () => sendAccountLinks(email, now, opts) };
}

/** Admission and send in one call, for tests and any caller with no response to answer first. */
export async function requestAccountLink(rawEmail: string, opts: AccountLinkOptions): Promise<AccountLinkOutcome> {
  const admission = await admitAccountLink(rawEmail, opts);
  return admission.kind === "admitted" ? admission.run() : admission;
}

async function sendAccountLinks(email: string, now: Date, opts: AccountLinkOptions): Promise<AccountLinkOutcome> {
  const sender = opts.sender === undefined ? customerEmailSender() : opts.sender;
  if (!sender) return { kind: "email_unavailable" };

  const slugs = await (opts.ownedSlugs ?? subscriptionSlugsOwnedBy)(email);
  const saleHold = opts.saleHold ?? saleHoldOf;
  const businessName = opts.businessName ?? ((slug: string) => storeTenantFacts().businessName(slug));
  const sent: string[] = [];
  for (const slug of slugs) {
    try {
      // SG1: never mail about a made-up sample. Checked here so one sample
      // slug skips itself and not the owner's real sites.
      refuseSampleTenant(slug, "transactional_email");
    } catch (err) {
      if (err instanceof SampleRecordRefusal) continue;
      throw err;
    }
    // PB1: a held site gets no link, as on the claim form.
    if ((await saleHold(slug)).held) continue;
    const name = await businessName(slug);
    if (!name) continue;
    try {
      const message = await buildMagicLinkMessage({ email, slug, businessName: name, origin: opts.origin, now });
      const result = await sendCustomerEmail(slug, message, sender);
      if (result.ok) sent.push(slug);
    } catch (err) {
      // One site's failure never stops the others. Never log the message: it holds the link.
      console.error(`[account-link] send failed: ${err instanceof Error ? err.name : "unknown"}`);
    }
  }
  return { kind: "done", sent };
}

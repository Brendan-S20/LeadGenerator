import type { EmailMessage } from "@/lib/providers/email";
import { supportReplyToOf } from "@/lib/providers/email/support-inbox";
import { tierById, type TierId } from "@/lib/providers/billing";
import type { CheckoutReceiptLine, SubscriptionRecord } from "@/app/_lib/billing/store";
import { watchedReplyTo } from "@/app/_lib/photos/email";
import { mintPreviewToken } from "@/app/_lib/preview-token";
import { composeReceiptEmail, composeSubscriptionCanceledEmail, NoticeCompositionError } from "./notices";
import { canceledSiteOf, ownerTimeZoneOf, profileManagerAccessOf, tenantDomainOf } from "./tenant-state";

/**
 * Builds the customer's receipt and his own cancel notice from his records,
 * in the approved wording (`./notices.ts`). Each returns the message to send,
 * or a named refusal and nothing to send: a missing fact never becomes a
 * guessed sentence (INV-28 ruling 2026-09-27, growth's rule accepted there).
 * The callers send; these never do, and never log a message.
 */

export type ReceiptMessage = Extract<EmailMessage, { readonly template: "receipt" }>;
export type CanceledMessage = Extract<EmailMessage, { readonly template: "subscription_canceled" }>;

export type NoticeBuild<M> = { readonly ok: true; readonly message: M } | { readonly ok: false; readonly reason: NoticeRefusal };

export type NoticeRefusal = "no_recipient" | "no_tier" | "no_receipt" | "no_reply_to" | "no_site_link" | "not_canceled" | "compose_failed";

const TENANT_ROOT = process.env.TENANT_ROOT_DOMAIN ?? "customerready.app";

/** The owner's site link, the one the account page shows: the tenant host with a share token (ADR-0008). Throws without the preview secret. */
export async function tenantSiteLink(slug: string): Promise<string> {
  return `https://${slug}.${TENANT_ROOT}/?k=${await mintPreviewToken(slug)}`;
}

export interface NoticeDeps {
  readonly siteLink?: (slug: string) => Promise<string>;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly now?: Date;
  /** The business's own zone. Read from its facts (`ownerTimeZoneOf`) when absent. */
  readonly timeZone?: string;
}

/**
 * The receipt for the subscription's latest charge. Test mode today: the
 * only checkout is the fake, and every `ReceiptLine` is `test: true`. The
 * amount is the charge's own, never the tier's list price; the next charge is
 * the record's `currentPeriodEnd` as the provider's event set it.
 */
export async function buildReceiptMessage(
  subscription: SubscriptionRecord,
  opts: { readonly origin: string } & NoticeDeps,
): Promise<NoticeBuild<ReceiptMessage>> {
  if (!subscription.ownerEmail) return { ok: false, reason: "no_recipient" };
  if (!subscription.tier) return { ok: false, reason: "no_tier" };
  // The test checkout's own row. A live first charge has its own builder
  // below (`buildLiveCheckoutReceiptMessage`, issue #38); renewals are
  // covered by Stripe's own receipt emails (docs/12-go-live.md, section 5).
  const receipt = subscription.receipts.filter((r): r is CheckoutReceiptLine => r.type === "checkout.completed").at(-1);
  if (!receipt) return { ok: false, reason: "no_receipt" };
  const tier = tierById(subscription.tier);

  let siteUrl: string;
  try {
    siteUrl = await (opts.siteLink ?? tenantSiteLink)(subscription.slug);
  } catch {
    return { ok: false, reason: "no_site_link" };
  }

  const paidAt = new Date(receipt.at);
  const nextChargeAt = subscription.currentPeriodEnd ? new Date(subscription.currentPeriodEnd) : null;
  try {
    const copy = composeReceiptEmail({
      tier,
      payment: { mode: "test", paidAt },
      nextChargeAt,
      accountUrl: `${opts.origin}/account`,
      siteUrl,
      domain: await tenantDomainOf(subscription.slug),
      timeZone: opts.timeZone ?? (await ownerTimeZoneOf(subscription.slug)),
      ...(opts.now ? { now: opts.now } : {}),
    });
    return {
      ok: true,
      message: {
        to: subscription.ownerEmail,
        // Issue #83: the receipt names the support inbox, like every human-facing email.
        replyTo: supportReplyToOf(opts.env ?? process.env),
        template: "receipt",
        data: {
          tenantSlug: subscription.slug,
          tierName: tier.name,
          amountUsd: receipt.priceUsd,
          paidAt,
          nextChargeAt,
          subject: copy.subject,
          text: copy.text,
          test: receipt.test,
        },
      },
    };
  } catch (err) {
    if (err instanceof NoticeCompositionError) return { ok: false, reason: "compose_failed" };
    throw err;
  }
}

/** What Stripe reports a live checkout charged (`checkoutReceiptFacts`), the fields the receipt reads. */
export interface LiveCheckoutCharge {
  readonly live: boolean;
  readonly amountPaidCents: number;
  readonly currency: string;
  readonly paidAt: Date;
  readonly nextChargeAt: Date | null;
}

/**
 * Issue #38: the receipt for a LIVE Stripe checkout, in the same approved
 * `receipt` wording as the test one, on its live branch ("Paid {amount} on
 * {date}."). Every money fact is the charge's own as Stripe reports it: the
 * amount actually paid, when it was paid, and the subscription's next charge
 * (no line when none is scheduled). Dates are in the business's own time
 * zone. Refused, and nothing to send, for a charge that is not live, not in
 * US dollars, or a record with no owner or tier.
 */
export async function buildLiveCheckoutReceiptMessage(
  subscription: SubscriptionRecord,
  charge: LiveCheckoutCharge,
  opts: { readonly origin: string } & NoticeDeps,
): Promise<NoticeBuild<ReceiptMessage>> {
  if (!subscription.ownerEmail) return { ok: false, reason: "no_recipient" };
  if (!subscription.tier) return { ok: false, reason: "no_tier" };
  if (charge.live !== true || charge.currency !== "usd" || !Number.isInteger(charge.amountPaidCents) || charge.amountPaidCents < 0) {
    return { ok: false, reason: "no_receipt" };
  }
  const tier = tierById(subscription.tier);

  let siteUrl: string;
  try {
    siteUrl = await (opts.siteLink ?? tenantSiteLink)(subscription.slug);
  } catch {
    return { ok: false, reason: "no_site_link" };
  }

  const amountUsd = charge.amountPaidCents / 100;
  try {
    const copy = composeReceiptEmail({
      tier,
      payment: { mode: "live", paidAt: charge.paidAt, amountPaidUsd: amountUsd },
      nextChargeAt: charge.nextChargeAt,
      accountUrl: `${opts.origin}/account`,
      siteUrl,
      domain: await tenantDomainOf(subscription.slug),
      timeZone: opts.timeZone ?? (await ownerTimeZoneOf(subscription.slug)),
      ...(opts.now ? { now: opts.now } : {}),
    });
    return {
      ok: true,
      message: {
        to: subscription.ownerEmail,
        // Issue #83: the receipt names the support inbox, like every human-facing email.
        replyTo: supportReplyToOf(opts.env ?? process.env),
        template: "receipt",
        data: {
          tenantSlug: subscription.slug,
          tierName: tier.name,
          amountUsd,
          paidAt: charge.paidAt,
          nextChargeAt: charge.nextChargeAt,
          subject: copy.subject,
          text: copy.text,
          test: false,
        },
      },
    };
  } catch (err) {
    if (err instanceof NoticeCompositionError) return { ok: false, reason: "compose_failed" };
    throw err;
  }
}

/**
 * The customer's own cancel notice ("You canceled"). Call it only from the
 * customer's cancel (`cancelAction`), never from a billing webhook: a cancel
 * that arrives from billing did not come from the owner (INV-28 ruling
 * 2026-09-27 item 6). The cancel is immediate today (the account page's only
 * cancel), so the plan ended at `canceledAt`. The watched reply-to is
 * required; without `NORTHLIGHT_REPLY_TO` nothing is built.
 */
export async function buildCanceledMessage(
  subscription: SubscriptionRecord,
  args: { readonly to: string; readonly businessName: string; readonly tier: TierId | null; readonly test: boolean } & NoticeDeps,
): Promise<NoticeBuild<CanceledMessage>> {
  if (!args.to) return { ok: false, reason: "no_recipient" };
  if (subscription.state !== "canceled" || !subscription.canceledAt) return { ok: false, reason: "not_canceled" };
  if (!args.tier) return { ok: false, reason: "no_tier" };
  const replyTo = watchedReplyTo(args.env);
  if (!replyTo) return { ok: false, reason: "no_reply_to" };

  const tierName = tierById(args.tier).name;
  const canceledAt = new Date(subscription.canceledAt);
  try {
    const [site, profileManagerAccess, domain] = await Promise.all([
      canceledSiteOf(subscription.slug),
      profileManagerAccessOf(subscription.slug),
      tenantDomainOf(subscription.slug),
    ]);
    const timeZone = args.timeZone ?? (await ownerTimeZoneOf(subscription.slug));
    const copy = composeSubscriptionCanceledEmail({
      businessName: args.businessName,
      tierName,
      canceledAt,
      ends: { timing: "immediately" },
      site,
      profileManagerAccess,
      domain,
      test: args.test,
      timeZone,
      ...(args.now ? { now: args.now } : {}),
    });
    return {
      ok: true,
      message: {
        to: args.to,
        replyTo,
        template: "subscription_canceled",
        data: {
          businessName: args.businessName,
          tenantSlug: subscription.slug,
          tierName,
          canceledAt,
          timing: "immediately",
          endsAt: canceledAt,
          subject: copy.subject,
          text: copy.text,
          test: args.test,
        },
      },
    };
  } catch (err) {
    if (err instanceof NoticeCompositionError) return { ok: false, reason: "compose_failed" };
    throw err;
  }
}

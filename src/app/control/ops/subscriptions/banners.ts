import { aboutMinutes, parseRetryMinutes } from "@/app/_lib/accounts/copy";
import { RESEND_ATTEMPTS_PER_24_H, RESEND_PER_24_H, RESEND_PER_2_MIN, type LifecycleAttention, type LifecycleOutcome, type LifecycleRefusal } from "@/app/_lib/ops/customer-write";
import { auditFailedBanner } from "@/app/control/ops/uploads/banners";

/**
 * What /ops/subscriptions says after a lifecycle act (slice 6d). The redirect
 * carries only identifiers (`life`, `code`, `notice`, `slug`, `audit`,
 * `retry`, whole minutes, for a rate limit, and `lost`, the
 * signed proof of an act whose unsent notice could not be recorded); every
 * sentence is fixed here, so nothing from the URL is echoed but a slug that
 * passed the slug pattern. Never an address, never a link.
 */

export type BannerTone = "ok" | "warn" | "bad";

export interface LifecycleBanner {
  readonly tone: BannerTone;
  readonly text: string;
  /** Where to retry a notice that could not be recorded (issue #809). */
  readonly retry?: { readonly href: string; readonly label: string };
}

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

/** The ops sign-in link limit in words, from the constants it enforces (issue #103). */
const RESEND_LIMITS = `(${RESEND_PER_2_MIN} per 2 minutes, ${RESEND_PER_24_H} per 24 hours, ${RESEND_ATTEMPTS_PER_24_H} attempts per 24 hours)`;

/**
 * A refusal's sentence. A `rate_limited` refusal with a wait says when a
 * sign-in link may go out again; without one, the fixed line.
 */
export function refusalText(code: LifecycleRefusal, retryMinutes?: number | null): string {
  if (code === "rate_limited" && typeof retryMinutes === "number") {
    return `Sign-in link limit reached for this account. Try again in ${aboutMinutes(retryMinutes)} ${RESEND_LIMITS}.`;
  }
  return REFUSAL_TEXT[code];
}

/** Each refusal, by name. Every one wrote no row and sent nothing. */
export const REFUSAL_TEXT: Readonly<Record<LifecycleRefusal, string>> = {
  reason_required: "Choose a reason from the list. There is no other reason and no free text.",
  timing_required: "Choose when the cancel takes effect. There is no default.",
  resume_required: "Choose until resumed, or a resume date within the next year.",
  payment_failed_needs_immediately: "A payment failed cancel takes effect immediately, never at period end.",
  ledger_unavailable:
    "The operator audit ledger cannot be read on this deployment, so the rate limit and any held notice cannot be checked.",
  no_subscription: "This tenant has no active subscription to change.",
  no_recipient: "No account address is on file for this tenant, so no one could be told.",
  no_email_sender: "No transactional email sender is configured, so the customer could not be told.",
  no_reply_to: "NORTHLIGHT_REPLY_TO is not set, so the customer would have nowhere to reply.",
  billing_not_live:
    "Live billing is not on for this deployment. Test billing runs only locally and in tests; under the database only live billing is accepted.",
  notice_unapproved: "The notice for this act is not approved, so the act is refused.",
  notice_facts_missing: "A fact the notice needs is missing (the business name or the plan).",
  subscription_canceled: "The subscription is already canceled.",
  cancel_pending:
    "The billing provider shows a cancel already scheduled for this subscription (at period end or on a date), so a pause is refused.",
  reason_unavailable: "Payment failed is offered only while the billing provider shows the subscription past due.",
  pending_charges:
    "The customer has pending charges that are not on an invoice yet, which Stripe would collect at period end, so \"You won't be charged after that\" would be false. Nothing here removes them.",
  outstanding_notice: "A notice is still owed to this customer. Repeat the act that is held to send it first.",
  rate_limited: `Sign-in link limit reached for this account. Try again in a few minutes ${RESEND_LIMITS}.`,
  open_invoice: "The subscription has an open invoice, which Stripe keeps retrying through a pause, so the pause notice would be false.",
  draft_invoice:
    "The subscription has a draft invoice made before the pause, which can still finalize and charge for the paused time, so the pause notice would be false. Nothing here deletes or voids it.",
  no_subscription_at_provider: "The billing provider has no subscription for this tenant's checkout.",
  billing_error:
    "The billing provider refused or failed, so nothing was recorded here. Check the subscription at the provider before repeating.",
};

function outcomeText(outcome: LifecycleOutcome, notice: string | null, slug: string): LifecycleBanner {
  const sent = notice === "sent";
  switch (outcome) {
    case "paused":
      // Issue #251: the take-down failed, so the notice (which says the public site is offline) is held.
      if (notice === "held_unpublish_failed") {
        return {
          tone: "warn",
          text: `Paused ${slug}, but the public site could not be taken down, so the notice is held. It is listed under needs attention; repeat the same pause to retry the take-down and send it.`,
        };
      }
      return sent
        ? { tone: "ok", text: `Paused ${slug}. The customer was sent the pause notice.` }
        : { tone: "warn", text: `Paused ${slug}, but the notice did not send. It is listed under needs attention; repeat the same pause to send it.` };
    case "canceled":
      // Issue #804: an immediate cancel's notice says the site is offline, so a failed take-down holds it.
      if (notice === "held_unpublish_failed") {
        return {
          tone: "warn",
          text: `Canceled ${slug}, but the public site could not be taken down, so the notice is held. It is listed under needs attention; repeat the same cancel to retry the take-down and send it.`,
        };
      }
      return sent
        ? { tone: "ok", text: `Canceled ${slug}. The customer was sent the cancel notice.` }
        : { tone: "warn", text: `Canceled ${slug}, but the notice did not send. It is listed under needs attention; repeat the same cancel to send it.` };
    case "held":
      return {
        tone: "warn",
        text: `Canceled ${slug}, but an open invoice was not voided, so the notice is held. Repeat the same cancel; the notice sends when it returns clean.`,
      };
    case "notice_sent":
      return sent
        ? { tone: "ok", text: `The owed notice was sent to ${slug}.` }
        : { tone: "warn", text: `The owed notice to ${slug} did not send again. It stays under needs attention.` };
    case "unchanged":
      return { tone: "ok", text: `Nothing changed for ${slug}: the subscription was already in that state. No notice was sent and no row was written.` };
    case "signin_sent":
      return sent
        ? { tone: "ok", text: `A sign-in link was sent to ${slug}'s account address on file.` }
        : { tone: "warn", text: `The sign-in link to ${slug} did not send. A failed send does not count against the ${RESEND_PER_24_H} a day, only toward the ${RESEND_ATTEMPTS_PER_24_H} attempts a day.` };
  }
}

/**
 * Issue #809: the act landed, its notice is unsent, and the row that would list
 * it did not save. So nothing lists it, and this says so in place of the usual
 * line. The link carries the act's signed proof back to the confirm page. A
 * pause can still be listed: the billing webhook records it on its own.
 */
function unrecordedBanner(outcome: "paused" | "canceled" | "held", notice: string | null, slug: string, lost: string | null, listed: boolean): LifecycleBanner {
  const action = outcome === "paused" ? "pause" : "cancel";
  const did = outcome === "paused" ? "Paused" : "Canceled";
  const why =
    outcome === "held"
      ? "but an open invoice was not voided, so the notice is held"
      : notice === "held_unpublish_failed"
        ? "but the public site could not be taken down, so the notice is held"
        : "but the notice did not send";
  if (listed) {
    return { tone: "warn", text: `${did} ${slug}, ${why}. The customer has not been told. The pause notice for ${slug} is listed under needs attention; repeat it from there to send it.` };
  }
  const told = `${did} ${slug}, ${why}. That could not be recorded, so it is NOT listed under needs attention and the customer has not been told.`;
  if (lost === null) return { tone: "bad", text: `${told} It cannot be retried from here.` };
  const query = new URLSearchParams({ action, slug, lost });
  return {
    tone: "bad",
    text: `${told} Retry it from here before you leave this page: the link works for 7 days and is the only way back to it.`,
    retry: { href: `/ops/subscriptions/confirm?${query.toString()}`, label: `Retry the ${action} and its notice` },
  };
}

const OUTCOMES: ReadonlySet<string> = new Set<LifecycleOutcome>(["paused", "canceled", "held", "notice_sent", "unchanged", "signin_sent"]);

/**
 * The banner for the redirect's query, or null when there is nothing (or nothing
 * valid) to say. `attention` is what the page lists. Only a listed pause can be
 * the notice of a pause whose row was lost; it says nothing about a cancel.
 */
export function lifecycleBanner(q: { life?: string; code?: string; notice?: string; slug?: string; retry?: string; audit?: string | string[]; lost?: string | string[] }, attention: readonly Pick<LifecycleAttention, "slug" | "kind">[] | null = null): LifecycleBanner | null {
  const slug = typeof q.slug === "string" && SLUG.test(q.slug) ? q.slug : null;
  if (q.life === "refused") {
    const code = q.code ?? "";
    if (!Object.prototype.hasOwnProperty.call(REFUSAL_TEXT, code)) return null;
    const text = refusalText(code as LifecycleRefusal, parseRetryMinutes(q.retry));
    const tail = code === "billing_error" ? "" : " Nothing was changed.";
    return { tone: "bad", text: `Refused${slug ? ` for ${slug}` : ""} (${code}). ${text}${tail}` };
  }
  if (slug === null || typeof q.life !== "string" || !OUTCOMES.has(q.life)) return null;
  const notice = typeof q.notice === "string" ? q.notice : null;
  const unsaved = auditFailedBanner(q.audit) !== null;
  if (unsaved && (q.life === "held" || ((q.life === "paused" || q.life === "canceled") && notice !== "sent"))) {
    const listed = q.life === "paused" && (attention ?? []).some((item) => item.slug === slug && item.kind === "pause");
    return unrecordedBanner(q.life, notice, slug, typeof q.lost === "string" ? q.lost : null, listed);
  }
  return outcomeText(q.life as LifecycleOutcome, notice, slug);
}

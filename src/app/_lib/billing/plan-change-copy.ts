import type { PlanChangePreview, Tier } from "@/lib/providers/billing";

/**
 * Plan switching copy (issue #62, ADR-0037). Placeholders until Brendan
 * approves the PR (labels: approval billing, legal, visual). The proration
 * rule is stated in plain words on the confirm page, before the button, and
 * matches what the adapters send Stripe: the change takes effect now, the
 * rest of the billing month is prorated, an upgrade's difference is charged
 * today, a downgrade's unused part becomes an account credit used on the next
 * bills until it runs out (it can be more than one bill), nothing
 * is refunded, and the billing date stays.
 */

export const PLAN_CHANGE_HEADING = "Change your plan";

/** The account page's section, for an active plan with somewhere to move. */
export const PLAN_CHANGE_SECTION = {
  heading: "Change your plan",
  intro: "You can move between plans at any time. You will see the price and what you pay today before anything changes.",
} as const;

export function planChangeLinkLabel(to: Tier): string {
  return `Switch to ${to.name}, $${to.priceUsd}/mo`;
}

export function planChangeTitle(from: Tier, to: Tier): string {
  return `Move from ${from.name} to ${to.name}`;
}

export function planChangePriceLine(to: Tier): string {
  return `${to.name} is $${to.priceUsd} a month, month to month.`;
}

/** The rule, in the words the issue asks for. Same text for every change. */
export const PLAN_CHANGE_RULE_LINE =
  "The change takes effect now and your billing date stays the same. We prorate the rest of this billing month: moving up, you pay the difference today; moving down, the unused part of this month becomes a credit on your account, used on your next bills until it runs out. We do not refund any part of a month you already paid for.";

function usd(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

/** What this change costs or credits, from the provider's own preview. Only USD is stated; anything else gets the general line. */
export function planChangeAmountLine(preview: PlanChangePreview, to: Tier): string {
  if (preview.currency !== "usd") return "The amount for the rest of this month is worked out when the change runs.";
  if (preview.direction === "upgrade") {
    return `Today we charge ${usd(preview.chargeNowCents)} to your card on file for the rest of this billing month on ${to.name}. After that, ${to.name} is $${to.priceUsd} on your usual billing date.`;
  }
  return `${usd(preview.creditCents)} for the unused part of this month becomes a credit on your account. It is used on your next bills until it runs out. ${to.name} is $${to.priceUsd} a month from your usual billing date.`;
}

/** Shown only on a move down. Nothing on the site is deleted by a plan change. */
export const PLAN_CHANGE_DOWNGRADE_LINE =
  "Features that are not part of the new plan stop when the change runs. Your site stays up and nothing on it is deleted.";

export function planChangeButtonLabel(to: Tier): string {
  return `Change to ${to.name}`;
}

/** Beside the TEST marker on a test-mode change. */
export const PLAN_CHANGE_TEST_LINE = "Test mode. No real card is charged.";

export const PLAN_CHANGE_BACK = "Keep my current plan";

/** Above a fresh preview when the owner pressed the button on one older than 30 minutes. Nothing was changed. */
export const PLAN_CHANGE_EXPIRED_LINE =
  "That price check was more than 30 minutes old, so we did not change your plan. Here is an updated one. Check it, then press the button again.";

/** The confirm page's refusal: the preview could not be made, or the plan cannot change now. */
export const PLAN_CHANGE_UNAVAILABLE_LINE =
  "We can't change your plan right now. Your plan is unchanged. If you have an unpaid bill or a scheduled cancel, that comes first.";

/**
 * Issue #597: the confirm page opened for the plan the owner is already on (Back or a
 * reload after a change went through). Not a refusal, so it does not blame a bill or a cancel.
 */
export function planChangeAlreadyLine(current: Tier): string {
  return `You are already on ${current.name}. Nothing changed.`;
}

/** /account lines after a change, keyed by `?plan=` or `?error=`. */
export const PLAN_CHANGE_DONE_LINE = "Your plan change went through. This page shows the new plan once the company that takes card payments confirms it, usually within a few seconds.";
export const PLAN_CHANGE_FAILED_LINE = "We couldn't change your plan. Your plan is unchanged and nothing was charged.";
export const PLAN_CHANGE_PAYMENT_FAILED_LINE = "The charge for the new plan didn't go through, so your plan is unchanged. Check the card on file with your bank, then try again.";

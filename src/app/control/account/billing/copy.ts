import type { EmbeddedRefusal } from "@/app/_lib/billing/embedded/contract";

/**
 * Embedded billing page copy. Plain words, no em dashes, and no name for the
 * card processor anywhere (Brendan, 2026-11-24). The price, renewal, cancel
 * and no-refund lines are not repeated here: the pay page reads them from
 * `src/app/_lib/billing/copy.ts` (CANCEL_TERMS_LINE, CHECKOUT_TERMS_CONSENT).
 */

export interface PlanFacts {
  readonly name: string;
  readonly priceUsd: number;
}

export const TEST_LINE = "Test mode. No real card is charged.";
export const TEST_BANNER = "TEST MODE. Use a test card. No real card is charged.";

export const PAY = {
  eyebrow: "CustomerReady",
  termsFirst: "Tick the box above to show the card form.",
  loading: "Getting the payment form ready.",
  cardHeading: "Card details",
  button: (priceUsd: number) => `Pay $${priceUsd}`,
  buttonLoading: "Getting ready",
  buttonWorking: "Confirming your payment",
  working: "Confirming your payment. If your bank asks you to verify it, finish that step in the window that opens. Please keep this page open.",
  declined: "Your card was declined. Nothing was charged. Check the details or try another card, then press the button again.",
  authFailed: "Your bank could not verify this payment, or the check was closed before it finished. Nothing was charged. Try again or use another card.",
  unknownFailure: "We could not confirm this payment. Before you try again, check your billing page, so you are not charged twice.",
  blocked: "The card form could not load. Check your connection, turn off any content blocker for this page, then try again.",
  offline: "You appear to be offline. Reconnect, then try again.",
  retry: "Try again",
  confirming: "We have your payment details and are waiting for your bank to confirm. This usually takes a few seconds.",
  stillConfirming:
    "This is taking longer than usual. Your plan is not active yet and we will not call it paid until it is confirmed. Check your billing page in a few minutes before paying again.",
  confirmed: (planName: string) => `Your ${planName} plan is active.`,
  toBilling: "Go to billing",
  toAccount: "Back to your account",
  unavailable: "Billing is not available for this account right now.",
  signedOut: "Use the link from your claim email to sign in, then come back to this page.",
  alreadyOn: "You already have a plan. Manage it on your billing page.",
  invalidPlan: "That plan is not available. Pick a plan from your account.",
} as const;

export const BILLING = {
  eyebrow: "CustomerReady",
  heading: "Billing",
  noPlan: "You do not have a plan yet.",
  choose: "Choose a plan",
  confirming: "We are confirming your payment. Your plan will show here once it is confirmed. This page checks on its own.",
  stillConfirming: "Still confirming. Your plan is not active yet. Check back in a few minutes.",
  pastDue: (amount: string | null) =>
    amount ? `Your last payment did not go through. ${amount} is due. Pay now to keep your plan running.` : "Your last payment did not go through. Pay now to keep your plan running.",
  payNow: "Pay now",
  canceled: "Your plan has ended. Your account is still here and you can start a plan again.",
  startAgain: "Start a plan",
  planHeading: "Your plan",
  nextCharge: "Next charge",
  noNextCharge: "No further charge is scheduled.",
  endsOn: (date: string) => `Your plan ends on ${date} and does not renew. If you have an unpaid bill, we still charge your card for it.`,
  cardHeading: "Card on file",
  noCard: "No card on file.",
  cardLine: (brand: string, last4: string, exp: string) => `${brand} ending ${last4}, expires ${exp}`,
  updateCard: "Update card",
  cardWorking: "Saving your card. If your bank asks you to verify it, finish that step in the window that opens.",
  cardSettled: "Your new card is now the card on file.",
  cardPending: "We are confirming your new card. This page will show it once it is confirmed.",
  cardFailed: "We could not save that card. Your card on file is unchanged. Check the details or try another card.",
  saveCard: "Save card",
  cancelEdit: "Never mind",
  changeHeading: "Change your plan",
  changeIntro: "You can move between plans at any time. You will see what you pay today before anything changes.",
  switchTo: (name: string, priceUsd: number) => `Switch to ${name}, $${priceUsd}/mo`,
  previewing: "Working out the price.",
  previewFailed: "We cannot change your plan right now. Your plan is unchanged.",
  chargeToday: (amount: string, name: string, priceUsd: number) =>
    `Today we charge ${amount} to your card on file for the rest of this billing month on ${name}. After that, ${name} is $${priceUsd} on your usual billing date.`,
  creditToday: (amount: string, name: string, priceUsd: number) =>
    `${amount} for the unused part of this month becomes a credit on your account. It is used on your next bills until it runs out. ${name} is $${priceUsd} a month from your usual billing date.`,
  rule: "The change takes effect now and your billing date stays the same. We do not refund any part of a month you already paid for.",
  downgradeNote: "Features that are not part of the new plan stop when the change runs. Your site stays up and nothing on it is deleted.",
  confirmChange: (name: string) => `Change to ${name}`,
  keepPlan: "Keep my current plan",
  previewExpired: "That price was more than a few minutes old, so we did not change your plan. Here is an updated one. Check it, then confirm again.",
  changeDeclined: "The charge for the new plan did not go through, so your plan is unchanged. Update your card first, then try again.",
  changeWorking: "Changing your plan. If your bank asks you to verify the charge, finish that step in the window that opens.",
  changeAuthFailed: "Your bank could not verify the charge, or the check was closed. Your plan is unchanged and nothing was charged.",
  changeConfirming: "The change was sent. We will show the new plan once it is confirmed.",
  changeConfirmed: (name: string) => `You are now on ${name}.`,
  cancelHeading: "Cancel your plan",
  cancelButton: "Cancel my plan",
  cancelAsk: (date: string | null) =>
    date
      ? `If you cancel, your plan and your site run until ${date}, the end of the month you paid for. Your plan does not renew. If you have an unpaid bill when you cancel, we still charge your card for it. We do not refund any part of a month you already paid for.`
      : "If you cancel, your plan and your site run to the end of the month you paid for. Your plan does not renew. If you have an unpaid bill when you cancel, we still charge your card for it. We do not refund any part of a month you already paid for.",
  cancelConfirm: "Yes, cancel at the end of the month",
  cancelKeep: "No, keep my plan",
  cancelDone: (date: string) => `Your plan is set to end on ${date}. Until then everything keeps working.`,
  undoCancel: "Keep my plan instead",
  undoDone: (date: string | null) => (date ? `Your plan will continue. The next charge is on ${date}.` : "Your plan will continue."),
  working: "Working",
  retry: "Try again",
  tryLater: "Something went wrong. Nothing was changed. Try again in a moment.",
  offline: "You appear to be offline. Reconnect, then try again.",
  blocked: "The card form could not load. Check your connection, turn off any content blocker for this page, then try again.",
  declined: "Your card was declined. Nothing was charged. Check the details or try another card.",
  authFailed: "Your bank could not verify this payment, or the check was closed. Nothing was charged. Try again or use another card.",
  payConfirming: "We have your payment and are waiting for your bank to confirm. This page checks on its own.",
  payConfirmed: "Your payment went through and your plan is active.",
  payAmount: (amount: string) => `Pay ${amount}`,
  back: "Back to your account",
} as const;

/** The line for a refusal the server sent. Never the server's own words. */
export function refusalLine(reason: EmbeddedRefusal): string {
  switch (reason) {
    case "signed_out":
      return PAY.signedOut;
    case "not_enabled":
    case "not_allowed":
      return PAY.unavailable;
    case "invalid_plan":
      return PAY.invalidPlan;
    case "terms_required":
      return "Agree to the Terms first, then try again.";
    case "already_subscribed":
      return PAY.alreadyOn;
    case "checkout_open":
      return "A payment for this account is already open in another window. Finish it there, or wait a few minutes and try again.";
    case "pending_charges":
      return "Your plan cannot change while a charge is still pending. Try again once it settles.";
    case "preview_expired":
      return BILLING.previewExpired;
    case "card_declined":
      return PAY.declined;
    case "payment_pending":
      return BILLING.payConfirming;
    case "unavailable":
      return BILLING.tryLater;
  }
}

export function money(cents: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase() }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency.toUpperCase()}`;
  }
}

/** A date in a fixed locale and zone, so the server and the browser print the same words. */
export function longDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
}

export function cardExpiry(month: number, year: number): string {
  return `${String(month).padStart(2, "0")}/${year}`;
}

export function brandName(brand: string): string {
  const known: Record<string, string> = { visa: "Visa", mastercard: "Mastercard", amex: "American Express", discover: "Discover", diners: "Diners Club", jcb: "JCB", unionpay: "UnionPay" };
  return known[brand.toLowerCase()] ?? "Card";
}

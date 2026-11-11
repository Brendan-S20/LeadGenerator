import type { ConnectStatus } from "@/lib/providers/db/stripe-connect";

/**
 * Fixed copy for the Stripe Connect section on /account (issue #174). Draft:
 * the shop's pricing and the store pages belong to #177 and #181, so nothing
 * here names a price. The merchant-of-record line is the proposed wording in
 * ADR-0051 and is pending legal review.
 */

export const CONNECT_HEADING = "Get paid for online orders";

export const CONNECT_INTRO =
  "Orders from your store are paid into your own Stripe account. You are the seller: Stripe pays you directly, takes its card fees from each payment, and you handle refunds and disputes in your Stripe dashboard. CustomerReady takes no cut of your sales.";

export const CONNECT_BUTTON: Readonly<Record<ConnectStatus, string | null>> = {
  not_connected: "Connect Stripe",
  onboarding_incomplete: "Finish Stripe setup",
  charges_enabled: null,
  payouts_enabled: null,
  disconnected: "Connect Stripe again",
};

export const CONNECT_STATUS_LABEL: Readonly<Record<ConnectStatus, string>> = {
  not_connected: "Not connected",
  onboarding_incomplete: "Setup not finished",
  charges_enabled: "Charges enabled",
  payouts_enabled: "Payouts enabled",
  disconnected: "Disconnected",
};

export const CONNECT_STATUS_LINE: Readonly<Record<ConnectStatus, string>> = {
  not_connected: "Stripe is not connected yet. Setup takes about ten minutes on Stripe's own pages.",
  onboarding_incomplete: "Stripe still needs a few details before you can take payments.",
  charges_enabled: "You can take payments. Stripe will start paying out once it has checked your bank details.",
  payouts_enabled: "You can take payments, and Stripe pays out to your bank.",
  disconnected: "Your Stripe account is no longer connected. Your store cannot take payments until you connect again.",
};

export const CONNECT_NEEDS_INFO_LINE = "Stripe has asked for more information. Open your Stripe dashboard to see what it needs.";

export const CONNECT_UNAVAILABLE_LINE = "Stripe setup is not available right now. Please try again later.";

export const CONNECT_MESSAGES: Readonly<Record<string, { readonly tone: "ok" | "error"; readonly line: string }>> = {
  returned: { tone: "ok", line: "Welcome back. Your Stripe status is below." },
  expired: { tone: "error", line: "That Stripe setup link expired. Press the button to get a new one." },
  unavailable: { tone: "error", line: CONNECT_UNAVAILABLE_LINE },
  failed: { tone: "error", line: "Stripe did not answer. Nothing changed. Please try again in a minute." },
  already_connected: { tone: "ok", line: "Stripe is already set up." },
};

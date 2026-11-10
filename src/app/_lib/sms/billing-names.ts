import type { TierId } from "@/lib/providers/billing";

/**
 * Issue #12: the approved allowances, overage rates and line item names, in
 * one place (approved by Brendan Oct 24 2026 at 12:06 PM ET, relayed by
 * Helm). Every customer-facing name is plain and never names the provider;
 * billing-names.test.ts fails if one does.
 *
 * These are metering inputs only. Nothing here creates a Stripe price or
 * invoice item: that is #62's, in the Stripe sandbox only, under approval:
 * billing.
 */

export const LINE_ITEMS = {
  texts: "Text messaging",
  pictureMessages: "Picture messages",
  callMinutes: "Call minutes",
  extraNumber: "Extra phone number",
  recordingMinutes: "Call recording",
  registration: "Text messaging registration",
} as const;

/** Overage rates in cents, per unit over the allowance. Recording bills every minute. */
export const OVERAGE_CENTS = {
  texts: 3,
  pictureMessages: 6,
  callMinutes: 5,
  recordingMinutes: 1,
  extraNumber: 300,
} as const;

export interface Allowance {
  readonly texts: number;
  readonly callMinutes: number;
  readonly numbers: number;
}

/** Included each month. Extra locations (#71) add to the pool; not built here. */
export const ALLOWANCES: Readonly<Record<TierId, Allowance>> = {
  foundation: { texts: 0, callMinutes: 0, numbers: 0 },
  growth: { texts: 200, callMinutes: 500, numbers: 1 },
  command: { texts: 1000, callMinutes: 1500, numbers: 3 },
};

/**
 * Registration fees at Twilio's cost, no markup (seen Oct 24 2026; confirm on
 * the Console at submit time). The monthly campaign fee is $1.50 or $10 by
 * campaign type and is NOT confirmed: the wizard had not shown it.
 */
export const REGISTRATION_CENTS = {
  brand: 450,
  vetting: 1500,
  campaignMonthlyLowVolume: 150,
  campaignMonthlyStandard: 1000,
} as const;

/** The owner's notice fires at this share of an allowance. */
export const OWNER_ALERT_SHARE = 0.8;

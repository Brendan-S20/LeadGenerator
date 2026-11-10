/**
 * Issue #68: what the Growth plan includes, approved by Brendan on Oct 24,
 * 2026 at 12:06 PM ET (relayed by Helm). Price stays $299.
 *
 * Usage over the included amounts bills at #12's rates as separate line
 * items with plain names (never "Twilio"). The owner is alerted at 80% of the
 * included texts and minutes. There is no hard cap and nothing rolls over.
 * Registration fees bill at cost as their own line item. #12 owns the meter,
 * the rates and the invoice lines; these are the plan's numbers it reads.
 *
 * Owner alerts do not count toward `includedTexts`: they go out on
 * CustomerReady's own campaign, not the client's, and #68 never meters them.
 * Texts in the client's name (the missed-call "press 1" text and two-way
 * texts, #158) do count, metered by #158.
 */
export const GROWTH_ALLOWANCE = {
  trackingNumbers: 1,
  includedCallMinutes: 500,
  includedTexts: 200,
  ownerAlertsPerDay: 20,
  usageAlertAt: 0.8,
  hardCap: false,
  rollover: false,
} as const;

export type AllowanceMeter = "texts" | "callMinutes";

/** Whether this month's use has reached the 80% alert for a meter. */
export function usageAlertDue(meter: AllowanceMeter, used: number): boolean {
  const included = meter === "texts" ? GROWTH_ALLOWANCE.includedTexts : GROWTH_ALLOWANCE.includedCallMinutes;
  return used >= Math.ceil(included * GROWTH_ALLOWANCE.usageAlertAt);
}

/** Units over the included amount this month. Never negative; never capped. */
export function overage(meter: AllowanceMeter, used: number): number {
  const included = meter === "texts" ? GROWTH_ALLOWANCE.includedTexts : GROWTH_ALLOWANCE.includedCallMinutes;
  return Math.max(0, used - included);
}

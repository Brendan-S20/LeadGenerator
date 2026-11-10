import type { TrackingNumberRow } from "@/lib/providers/db/call-tracking";
import { isE164, plainForwardTwiml, toE164, type E164 } from "@/lib/providers/telephony";

/**
 * Callers are never dropped. A live tracking number whose tenant's plan no
 * longer includes call tracking (a downgrade, a cancel, a plan that cannot be
 * read) still forwards: straight to the business's real number, with no log
 * row, no recording, no notice and no callbacks. The number itself is
 * released only by #12's teardown, after its grace period.
 *
 * Exported for the missed-call text work (#157, #158), which needs the same
 * "plan off, still forward" answer.
 */

/**
 * The business's real number: its confirmed business_facts phone as it
 * stands now, so a corrected phone is honored, or else the number calls were
 * set to forward to when the tracking number was bought. Never the tracking
 * number itself.
 */
export function realBusinessNumber(number: Pick<TrackingNumberRow, "e164" | "forwardTo">, ownerPhone: string | null | undefined): E164 {
  const confirmed = toE164(ownerPhone ?? null);
  if (confirmed && confirmed !== number.e164) return confirmed;
  return number.forwardTo as E164;
}

/** The TwiML for an untracked forward. The caller's own number shows when it is a US number, else the tracking number. */
export function passThroughForward(
  number: Pick<TrackingNumberRow, "e164" | "forwardTo">,
  call: { readonly from: string | null; readonly ownerPhone: string | null | undefined },
): string {
  const callerId: E164 = isE164(call.from) ? call.from : (number.e164 as E164);
  return plainForwardTwiml({ forwardTo: realBusinessNumber(number, call.ownerPhone), callerId });
}

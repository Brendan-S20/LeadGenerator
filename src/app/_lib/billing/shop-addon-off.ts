/**
 * With SHOP_ENABLED off, the account page asks one thing: does this
 * subscription still carry the store add-on, so that its owner can remove it.
 * One request, a short limit, and every failure reads as "don't know", which
 * draws the page exactly as without the add-on.
 *
 * Nothing we store can answer instead: an add made on the account page writes
 * no record of its own, and its receipt carries no tier and arrives by webhook.
 */

import { sessionOpenedByFake, stripeBillingProvider } from "@/lib/providers/billing";
import { planChangeControlsFor } from "./plan-change";

export const SHOP_ADDON_CHECK_MS = 1500;

export async function shopAddonLeftOn(sessionId: string, limitMs: number = SHOP_ADDON_CHECK_MS): Promise<boolean | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), limitMs);
  });
  const ask = async (): Promise<boolean | null> => {
    const controls = sessionOpenedByFake(sessionId) ? planChangeControlsFor(sessionId) : stripeBillingProvider({ maxAttempts: 1, timeoutMs: limitMs }).subscriptions;
    return controls ? await controls.shopAddonCarried({ sessionId }) : null;
  };
  try {
    return await Promise.race([ask().catch(() => null), limit]);
  } finally {
    clearTimeout(timer);
  }
}

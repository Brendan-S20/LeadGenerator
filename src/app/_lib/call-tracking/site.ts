import { loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { loadProspect } from "@/app/_lib/sites/store";
import type { CallTrackingStore } from "@/lib/providers/db/call-tracking";
import { isE164 } from "@/lib/providers/telephony";
import { CALL_TRACKING_LIVE } from "./flag";
import { trackingNumberAllows } from "./gate";
import { callTrackingStore } from "./wiring";

/**
 * Issue #11: a Command site shows its tracking number in place of the
 * owner's own, swapped into each page as it is served, the way the offer
 * banner is added (issue #67). The stored page is never changed, so turning
 * the flag off, a downgrade or a cancel shows the owner's number again on the
 * next view with no regenerate, and the QA gate's verdict on the stored page
 * stands: the swap changes digits only, in the places the renderer drew the
 * owner's number.
 *
 * The number comes from the tenant's `tracking_numbers` row, never from model
 * output. The owner's number is the confirmed business_facts phone; every
 * place the renderer drew it (header, hero and band call buttons, contact
 * block, footer, the tap-to-call bar, and LocalBusiness `telephone`) is
 * swapped. Text links (`sms:`) keep the owner's number: the tracking number
 * takes voice calls only. The Business Profile and citations keep the
 * owner's number (NAP consistency, scope update of Oct 24).
 *
 * Any failed read serves the page unchanged: the owner's own number still
 * reaches the owner.
 */

/** The owner's number as displayed, with each digit replaced by the tracking number's, so the site's format is kept. */
export function reformatLike(display: string, e164: string): string | null {
  const ownerDigits = display.replace(/\D/g, "");
  const track = e164.slice(2);
  const digits = ownerDigits.length === 11 ? `1${track}` : ownerDigits.length === 10 ? track : null;
  if (digits === null) return null;
  let i = 0;
  return display.replace(/\d/g, () => digits[i++]!);
}

const ESC: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!);

/** The page with every drawn instance of the owner's number swapped for the tracking number. Unchanged when either is unusable. */
export function withTrackingNumber(html: string, ownerPhone: string | null | undefined, trackingE164: string): string {
  if (!ownerPhone || !isE164(trackingE164)) return html;
  const ownerTen = ownerPhone.replace(/\D/g, "").slice(-10);
  if (ownerTen.length !== 10) return html;
  const shown = reformatLike(ownerPhone, trackingE164);
  if (shown === null) return html;
  const trackTen = trackingE164.slice(2);
  let out = html.split(`tel:+1${ownerTen}`).join(`tel:+1${trackTen}`);
  out = out.split(esc(ownerPhone)).join(esc(shown));
  if (esc(ownerPhone) !== ownerPhone) out = out.split(ownerPhone).join(shown);
  return out;
}

export interface TrackingServeDeps {
  readonly live?: boolean;
  /** GROWTH_SMS_ALERTS_LIVE (issue #68): Growth's one number shows on its site too. */
  readonly growthLive?: boolean;
  readonly store: () => CallTrackingStore;
  readonly subscription: (slug: string) => Promise<Pick<SubscriptionRecord, "state" | "tier">>;
  readonly ownerPhone: (slug: string) => Promise<string | null>;
}

export const defaultTrackingServeDeps: TrackingServeDeps = {
  store: callTrackingStore,
  subscription: loadSubscription,
  ownerPhone: async (slug) => (await loadProspect(slug))?.facts.phone ?? null,
};

/** The page with the tenant's site tracking number, or the page unchanged. Never throws. */
export async function serveWithTrackingNumber(html: string, slug: string, deps: TrackingServeDeps = defaultTrackingServeDeps): Promise<string> {
  try {
    // The flag first, so a page view reads nothing while call tracking is dark.
    const live = deps.live ?? CALL_TRACKING_LIVE;
    if (!live) return html;
    if (!trackingNumberAllows(await deps.subscription(slug), live, deps.growthLive)) return html;
    const number = await deps.store().activeNumber(slug, "site");
    if (!number) return html;
    return withTrackingNumber(html, await deps.ownerPhone(slug), number.e164);
  } catch {
    return html;
  }
}

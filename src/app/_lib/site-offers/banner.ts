import { loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { loadProspect, loadProspectVertical } from "@/app/_lib/sites/store";
import { ownerTimeZone } from "@/lib/geo/us-states";
import { PACK_IDS, type PackId } from "@/lib/industry/packs";
import { checkOfferBanner } from "@/lib/pipeline/offer-banner";
import type { SiteOfferRow, SiteOffersTable } from "@/lib/providers/db";
import type { BusinessFacts } from "@/lib/schemas/site";
import { hasOfferSlot, offerDayLabel, withOfferCoupon } from "./coupon";
import { dayIn, offerBannerAvailable, offerShowsOn, siteOfferStore } from "./store";

export { offerDayLabel };

/**
 * Issue #67: the offer banner, added to a page as it is served. A stored page
 * never carries it, so the banner comes down the day after its end date with
 * no regenerate, and a downgrade or a cancel takes it down on the next view.
 * Every serve path (the preview, the owner's publish view and the published
 * site) runs this. Any failed read serves the page unchanged: the banner never
 * costs a visitor the page.
 *
 * The text is checked again here against the record as it stands, so a fact
 * withdrawn after the owner saved (a free inspection taken off the record)
 * takes the banner down with it.
 */

const ESC: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!);

/**
 * Theme tokens only (ADR-0007): the accent and its ink, the pair the call bar
 * and the brand mark already carry, so every presentation's tested contrast
 * holds. Normal flow above the sticky header: first thing on a phone, and it
 * scrolls away rather than stacking over the page.
 */
export const OFFER_BANNER_CSS =
  ".offerbar{background:var(--accent);color:var(--accent-ink);font-size:15px;line-height:1.45;padding:10px 0;border-bottom:1px solid color-mix(in srgb, var(--ink) 30%, var(--accent))}" +
  ".offerbar .wrap{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 12px}" +
  ".offerbar strong{font-weight:700}" +
  ".offerbar .offerbar-end{font-weight:600;white-space:nowrap}" +
  ".offerbar .offerbar-terms{flex-basis:100%;font-size:13px}" +
  "@media (min-width:760px){.offerbar .wrap{justify-content:center;text-align:center}.offerbar .offerbar-terms{flex-basis:auto}}";

export function offerBannerHtml(offer: Pick<SiteOfferRow, "offerText" | "terms" | "endsOn" | "price">, now?: Date): string {
  const terms = offer.terms ? `<span class="offerbar-terms">${esc(offer.terms)}</span>` : "";
  /* Issue #196: the amount, when the owner typed one, leads the line. */
  const text = offer.price ? `${offer.price}: ${offer.offerText}` : offer.offerText;
  return `<aside class="offerbar" aria-label="Current offer"><div class="wrap"><strong>${esc(text)}</strong><span class="offerbar-end">Ends ${offerDayLabel(offer.endsOn, now)}.</span>${terms}</div></aside>`;
}

/**
 * Adds the banner above the site header (after the preview notice, when the
 * page has one) and its rules at the end of the head. A document without a
 * header or a head is returned as it came.
 *
 * Issue #196: on a page whose hero leaves a coupon slot (a direction theme
 * with the offer hero), the same offer is drawn as the hero coupon in that
 * slot instead, so one offer shows in one place.
 */
export function withOfferBanner(html: string, offer: Pick<SiteOfferRow, "offerText" | "terms" | "endsOn" | "price">, now?: Date): string {
  if (hasOfferSlot(html)) return withOfferCoupon(html, { offerText: offer.offerText, price: offer.price ?? null, terms: offer.terms, endsOn: offer.endsOn }, { now });
  const body = html.indexOf("<body");
  const header = body < 0 ? -1 : html.indexOf("<header>", body);
  const headEnd = html.indexOf("</head>");
  if (header < 0 || headEnd < 0 || headEnd > body) return html;
  return (
    html.slice(0, headEnd) +
    `<style>${OFFER_BANNER_CSS}</style>\n` +
    html.slice(headEnd, header) +
    `${offerBannerHtml(offer, now)}\n` +
    html.slice(header)
  );
}

export interface OfferServeDeps {
  readonly store: () => SiteOffersTable;
  readonly subscription: (slug: string) => Promise<Pick<SubscriptionRecord, "state" | "tier">>;
  readonly record: (slug: string) => Promise<{ facts: BusinessFacts; packId?: PackId } | null>;
}

const isPackId = (v: string | null): v is PackId => v !== null && (PACK_IDS as readonly string[]).includes(v);

export const defaultOfferServeDeps: OfferServeDeps = {
  store: siteOfferStore,
  subscription: loadSubscription,
  record: async (slug) => {
    const [prospect, vertical] = await Promise.all([loadProspect(slug), loadProspectVertical(slug)]);
    if (!prospect) return null;
    return { facts: prospect.facts, ...(isPackId(vertical) ? { packId: vertical } : {}) };
  },
};

/** The offer that shows on this tenant's pages right now, or null. Never throws. */
export async function activeOfferFor(slug: string, now: Date = new Date(), deps: OfferServeDeps = defaultOfferServeDeps): Promise<SiteOfferRow | null> {
  try {
    const offer = await deps.store().get(slug);
    if (!offer) return null;
    if (!offerBannerAvailable(await deps.subscription(slug))) return null;
    const record = await deps.record(slug);
    if (!record) return null;
    if (!offerShowsOn(offer, dayIn(ownerTimeZone(record.facts.region), now))) return null;
    if (!checkOfferBanner(offer, record.facts, record.packId, now).ok) return null;
    return offer;
  } catch {
    return null;
  }
}

/** The page with this tenant's live offer banner, or the page unchanged. */
export async function serveWithOfferBanner(html: string, slug: string, now: Date = new Date(), deps: OfferServeDeps = defaultOfferServeDeps): Promise<string> {
  const offer = await activeOfferFor(slug, now, deps);
  return offer ? withOfferBanner(html, offer, now) : html;
}

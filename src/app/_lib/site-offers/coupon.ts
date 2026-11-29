import { OFFER_SLOT_OPEN } from "@/lib/render/directions";

/**
 * Issue #196: the owner's offer as the hero coupon on a theme whose hero
 * leaves a coupon slot (bulletin, direction C). The same row as the banner
 * of issue #67 (`site_offers`, ADR-0037): the owner's own words, the
 * amount they typed, an optional terms line and the last day. It renders
 * only from that row, never from anything generated or inferred, and the
 * serve path (`withOfferBanner`) fills the slot per response, so an expired
 * offer stops rendering on the next view with no regenerate, and a hero with
 * no offer draws the slot empty, which the stylesheet hides.
 *
 * A leaf module on purpose: no store, no env, so the sample build (static,
 * `src/app/control/samples/_lib/build.ts`) can draw the demo's made-up offer
 * through exactly this markup.
 *
 * Theme tokens only (ADR-0007): ink and ink-muted on surface for the words,
 * the accent for the title and the dashed edge, surface on ink for the tag.
 * Every pair is one `checkPresentation` holds.
 */

export interface OfferCoupon {
  readonly offerText: string;
  /** The amount as the owner typed it ("$50 off", "from $189"), or null for no amount line. */
  readonly price: string | null;
  readonly terms: string | null;
  /** YYYY-MM-DD, the last day. */
  readonly endsOn: string;
}

export interface OfferCouponOptions {
  /** SG4 (docs/03): on a sample the tag says the offer is made up. */
  readonly sample?: boolean;
  /** The render clock: an end date in a later calendar year prints its year. */
  readonly now?: Date;
}

const ESC: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!);

const MONTH_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/**
 * "Nov 30", from YYYY-MM-DD. With the render clock, a day in a later
 * calendar year than the clock's carries its year ("Jan 31, 2027"), so a
 * January end date read in November is not taken as already past. Without a
 * clock, month and day only.
 */
export function offerDayLabel(endsOn: string, now?: Date): string {
  const day = MONTH_DAY.format(new Date(`${endsOn}T12:00:00.000Z`));
  const year = Number(endsOn.slice(0, 4));
  return now && year > now.getUTCFullYear() ? `${day}, ${year}` : day;
}

/** The tag over the coupon. The sample's wording is issue #196's, verbatim. */
export const COUPON_TAG = "Offer";
export const SAMPLE_COUPON_TAG = "Sample offer · made up";

export const OFFER_COUPON_CSS =
  ".coupon{position:relative;background:var(--surface);color:var(--ink);border:3px dashed var(--accent);border-radius:var(--radius);padding:24px 22px 18px;box-shadow:0 20px 50px rgba(0,0,0,.35);max-width:420px}" +
  /* Each selector is written twice, bare and under the hero's photo wrapper,
     so the words outrank the hero's own prose colour (`.hero.offer p`) and
     stay ink on surface inside the ink hero. */
  ".coupon p,.hero .vis-wrap .coupon p{margin:0;max-width:none;color:var(--ink)}" +
  ".coupon p.coupon-tag,.hero .vis-wrap .coupon p.coupon-tag{position:absolute;top:-13px;left:18px;background:var(--ink);color:var(--surface);font-size:11px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;padding:4px 10px;border-radius:4px;white-space:nowrap}" +
  ".coupon p.coupon-title,.hero .vis-wrap .coupon p.coupon-title{font-weight:700;font-size:19px;line-height:1.25;color:var(--accent)}" +
  ".coupon p.coupon-price,.hero .vis-wrap .coupon p.coupon-price{font-size:52px;line-height:1;font-weight:800;letter-spacing:-.02em;margin-top:8px}" +
  ".coupon p.coupon-terms,.hero .vis-wrap .coupon p.coupon-terms{font-size:14px;line-height:1.45;color:var(--ink-muted);margin-top:10px}" +
  ".coupon p.coupon-end,.hero .vis-wrap .coupon p.coupon-end{font-size:13px;font-weight:600;margin-top:12px;padding-top:10px;border-top:1px dashed var(--line)}";

export function offerCouponHtml(offer: OfferCoupon, opts: OfferCouponOptions = {}): string {
  const price = offer.price ? `<p class="coupon-price">${esc(offer.price)}</p>` : "";
  const terms = offer.terms ? `<p class="coupon-terms">${esc(offer.terms)}</p>` : "";
  return (
    `<aside class="coupon" aria-label="Current offer">` +
    `<p class="coupon-tag">${esc(opts.sample ? SAMPLE_COUPON_TAG : COUPON_TAG)}</p>` +
    `<p class="coupon-title">${esc(offer.offerText)}</p>${price}${terms}` +
    `<p class="coupon-end">Ends ${offerDayLabel(offer.endsOn, opts.now)}.</p></aside>`
  );
}

/** Whether the page's hero leaves a coupon slot. */
export function hasOfferSlot(html: string): boolean {
  return html.includes(OFFER_SLOT_OPEN);
}

/**
 * The page with the coupon in its hero slot and the coupon's rules at the
 * end of the head. A page without the slot, or without a head, is returned
 * as it came.
 */
export function withOfferCoupon(html: string, offer: OfferCoupon, opts: OfferCouponOptions = {}): string {
  const slot = html.indexOf(OFFER_SLOT_OPEN);
  const headEnd = html.indexOf("</head>");
  if (slot < 0 || headEnd < 0 || headEnd > slot) return html;
  const open = slot + OFFER_SLOT_OPEN.length;
  return (
    html.slice(0, headEnd) +
    `<style>${OFFER_COUPON_CSS}</style>\n` +
    html.slice(headEnd, open) +
    offerCouponHtml(offer, opts) +
    html.slice(open)
  );
}

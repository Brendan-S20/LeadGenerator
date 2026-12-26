import type { SectionKind } from "@/lib/schemas/site";
import type { SlotKind } from "@/lib/photos/slots";
import type { Theme } from "@/lib/design/themes";
import type { Presentation } from "@/lib/design/variation";

/**
 * The three directions of issue #196 (the CR #43 demo redesign). Brendan, Nov
 * 11 2026: "keep all three: A for plumbing, B for roofing, C for HVAC."
 *
 * A direction is a theme (`marquee`, `manor`, `bulletin` in
 * `src/lib/design/themes.ts`) plus the composition the renderer draws only
 * for a theme whose hero is `promise`, `bleed` or `offer`. Everything here is
 * keyed off that hero value, so the five earlier themes render byte for byte
 * as before, and a real owner on one of these themes gets the same
 * composition the demo shows. Nothing here is a model decision (ADR-0007):
 * the theme id is the model's whole design authority, and this file is design
 * data and CSS.
 *
 * What a direction adds, and where each value comes from:
 *
 *   - the hero sits on `ink`, with the trust bar folded in as a promise row
 *     (`promise`), the photo bled to the edge beside a solid copy panel
 *     (`bleed`), or the owner's offer coupon over the photo (`offer`);
 *   - `alert`: the record's `responsePromise`, verbatim, as a ribbon above
 *     the header;
 *   - `board`: a price board on the home page's services band, drawn from
 *     `priceRanges` and `priceDrivers` on the record, only where the home page
 *     has no pricing band of its own (so a pack that already prices the home
 *     page is not priced twice);
 *   - `work` and `town`: two owner photo positions (ADR-0019 decision 7's
 *     map, `src/lib/design/owner-positions.ts`, keeps the once-per-page rule):
 *     a work photo beside the named list band, a town photo beside the service
 *     area. The kinds are existing owner slot kinds; no new slot id exists.
 *
 * Every number on a direction page comes from the record (INV-9); every
 * colour is a theme token on a pair `checkPresentation` holds (ADR-0007). The
 * solid button on the ink hero carries a `surface` keyline, so its edge
 * clears WCAG 1.4.11 whatever the accent alternate measures against `ink`.
 */

export type DirectionHero = Extract<Theme["layout"]["hero"], "promise" | "bleed" | "offer">;

export interface Direction {
  readonly hero: DirectionHero;
  /** The page's trust bar is drawn inside the hero, under the actions, and not as a band. */
  readonly foldTrustBar: boolean;
  /** The response promise as a ribbon above the header. */
  readonly alert: boolean;
  /** A price board from the record on a home page with no pricing band. */
  readonly board: boolean;
  /** The hero leaves a slot the serve path fills with the owner's offer coupon. */
  readonly couponSlot: boolean;
  /** The rotated badge on the hero photo: the trade word and the town, from the type plate's own lookup. */
  readonly stamp: boolean;
  /** The bands that draw the work photo, and the slot kinds it takes, first present wins. */
  readonly work: { readonly in: readonly SectionKind[]; readonly kinds: readonly SlotKind[] };
  /** The bands that draw the town photo, and the slot kinds it takes. */
  readonly town: { readonly in: readonly SectionKind[]; readonly kinds: readonly SlotKind[] };
}

/**
 * The two positions, for the rendered gate (`qa-rendered.ts`), which checks
 * a served page without the theme: the union of what any direction draws.
 * A work photo is a crew or interior photo beside a services or process list;
 * a town photo is an exterior photo beside the service area.
 */
export const DIRECTION_WORK = { kinds: ["crew", "interior"] as readonly SlotKind[], sections: ["services", "process"] as readonly SectionKind[] };
export const DIRECTION_TOWN = { kinds: ["exterior"] as readonly SlotKind[], sections: ["service_area"] as readonly SectionKind[] };

const DIRECTIONS: Record<DirectionHero, Direction> = {
  promise: {
    hero: "promise",
    foldTrustBar: true,
    alert: false,
    board: true,
    couponSlot: false,
    stamp: true,
    work: { in: ["services"], kinds: ["crew", "interior"] },
    town: { in: ["service_area"], kinds: ["exterior"] },
  },
  bleed: {
    hero: "bleed",
    foldTrustBar: false,
    alert: false,
    board: true,
    couponSlot: false,
    stamp: false,
    work: { in: ["process"], kinds: ["crew", "interior"] },
    town: { in: ["service_area"], kinds: ["exterior"] },
  },
  offer: {
    hero: "offer",
    foldTrustBar: false,
    alert: true,
    board: true,
    couponSlot: true,
    stamp: false,
    work: { in: ["services"], kinds: ["crew", "interior"] },
    town: { in: ["service_area"], kinds: ["exterior"] },
  },
};

/** The direction a theme draws, or undefined for the five themes that draw none. */
export function directionOf(t: Theme): Direction | undefined {
  const hero = t.layout.hero;
  return hero === "promise" || hero === "bleed" || hero === "offer" ? DIRECTIONS[hero] : undefined;
}

/** The slot the serve path fills with the offer coupon (`withOfferBanner`). Empty, it draws nothing. */
export const OFFER_SLOT_OPEN = '<div class="offer-slot" data-offer-slot>';
export const OFFER_SLOT_HTML = `${OFFER_SLOT_OPEN}</div>`;

/**
 * The direction's stylesheet, appended after every theme rule so it wins on
 * equal specificity. Tokens only. The pairs it sets are: `surface` and
 * `inverse` on `ink` (the inverted band's own pairs), `accent-ink` on
 * `accent`, `ink` and `ink-muted` on `surface` and `surface-alt`, and
 * `accent` on `surface`, every one held by `checkPresentation`.
 */
export function directionCss(p: Presentation): string {
  const t = p.theme;
  const d = directionOf(t);
  if (!d) return "";
  const heading = `font-family:${t.font.heading};font-weight:${t.font.headingWeight}`;
  const common = `
/* Issue #196: the direction composition. The hero sits on ink. */
.hero.promise,.hero.bleed,.hero.offer{background:var(--ink);color:var(--surface);border-bottom:0}
.hero.promise h1,.hero.bleed h1,.hero.offer h1{color:var(--surface)}
.hero.promise .lead,.hero.bleed .lead,.hero.offer .lead{color:var(--surface)}
.hero.promise p,.hero.bleed p,.hero.offer p{color:var(--inverse)}
.hero.promise .eyebrow,.hero.bleed .eyebrow,.hero.offer .eyebrow{color:var(--surface)}
.hero.promise .hero-edge,.hero.bleed .hero-edge,.hero.offer .hero-edge{background-image:var(--edge)}
.hero.promise .grain,.hero.bleed .grain,.hero.offer .grain{color:var(--surface)}
/* The solid button keeps the accent on the ink hero. Its edge is a surface
   keyline, so 1.4.11 holds on every accent alternate; the text pair is the
   tested accent-ink on accent. */
.hero.promise .btn.solid,.hero.bleed .btn.solid,.hero.offer .btn.solid{background:var(--accent);color:var(--accent-ink);box-shadow:0 0 0 2px var(--surface), var(--sh-raised)}
.hero.promise .btn.solid:active,.hero.bleed .btn.solid:active,.hero.offer .btn.solid:active{box-shadow:0 0 0 2px var(--surface), var(--sh-pressed)}
.hero.promise .btn.ghost,.hero.bleed .btn.ghost,.hero.offer .btn.ghost{border-color:var(--surface);color:var(--surface);background:transparent;box-shadow:none}
.hero.promise .btn.ghost>span,.hero.bleed .btn.ghost>span,.hero.offer .btn.ghost>span{background:none;color:inherit}
.hero.promise a:focus-visible,.hero.bleed a:focus-visible,.hero.offer a:focus-visible{outline-color:var(--surface)}
.hero.promise .offer-terms,.hero.bleed .offer-terms,.hero.offer .offer-terms{color:var(--surface)}
.hero.promise .takeaways,.hero.bleed .takeaways,.hero.offer .takeaways{border-color:var(--surface);background:none}
.hero.promise .takeaways li,.hero.bleed .takeaways li,.hero.offer .takeaways li{color:var(--surface)}
.hero.promise .takeaways li::before,.hero.bleed .takeaways li::before,.hero.offer .takeaways li::before{background:var(--surface)}
.hero.promise .proofstrip,.hero.bleed .proofstrip,.hero.offer .proofstrip{border-color:color-mix(in srgb, var(--surface) 30%, transparent)}
.hero.promise .ps-item+.ps-item,.hero.bleed .ps-item+.ps-item,.hero.offer .ps-item+.ps-item{border-color:color-mix(in srgb, var(--surface) 30%, transparent)}
.hero.promise .ps-item,.hero.bleed .ps-item,.hero.offer .ps-item{border-color:color-mix(in srgb, var(--surface) 30%, transparent)}
.hero.promise .ps-v,.hero.bleed .ps-v,.hero.offer .ps-v{color:var(--surface)}
.hero.promise .ps-l,.hero.bleed .ps-l,.hero.offer .ps-l{color:var(--inverse)}
/* The photo wrapper, so a badge or a coupon can sit on the photo. */
.vis-wrap{position:relative;min-width:0}
.hero .vis-wrap .visual.photo{display:block;padding:0;min-height:0;aspect-ratio:3/2;background:var(--surface-alt);overflow:hidden}
.hero .vis-wrap .visual.tplate{box-shadow:0 0 0 2px color-mix(in srgb, var(--surface) 30%, transparent)}
/* The alert ribbon: the record's response promise, verbatim, on the accent. */
.alert{background:var(--accent);color:var(--accent-ink);font-size:15px;line-height:1.4;font-weight:600;padding:9px 0;text-align:center}
.alert p{margin:0 auto;max-width:none;color:inherit}
/* The work and town photos beside a list. */
.band.has-shot .band-body{display:grid;gap:var(--gap)}
.workshot,.townshot{margin:0;overflow:hidden;border-radius:var(--radius);background:var(--surface-alt);aspect-ratio:3/2}
.workshot picture,.townshot picture{display:block;width:100%;height:100%}
.workshot img,.townshot img{display:block;width:100%;height:100%;object-fit:cover;object-position:50% 50%}
.band.invert .workshot,.band.invert .townshot{box-shadow:0 0 0 1px color-mix(in srgb, var(--surface) 24%, transparent)}
/* The price board from the record (INV-9: the ranges and drivers verbatim). */
.priceboard{margin-top:var(--gap)}
.priceboard>h3{margin-bottom:14px}
/* The sticky bar on a direction carries the number, set a step up but on a
   tighter line, so the bar's height, which the header must clear (6.1),
   does not grow with it. */
.callbar a{letter-spacing:.01em;line-height:1.3}
@media (min-width:1040px){
  .band.has-shot .band-body{grid-template-columns:minmax(0,5fr) minmax(0,7fr);column-gap:48px;align-items:start}
  .band.has-shot .workshot,.band.has-shot .townshot{aspect-ratio:4/5;max-height:620px}
  .band.has-shot .items,.band.has-shot .plain,.band.has-shot .route{margin-top:0}
  .band.has-shot .band-body>.priceboard,.band.has-shot .band-body>.actions,.band.has-shot .band-body>form{grid-column:1/-1}
  .band.has-shot .items.cards{grid-template-columns:repeat(2,1fr)}
}
`;

  const promise = `
/* Marquee, direction A: the promise row is the trust bar, inside the hero. */
.hero.promise{padding-top:calc(var(--band-y) * .9 + var(--edge-h))}
.hero.promise .hero-copy{display:flex;flex-direction:column}
.hero .trustbar{background:none;color:var(--surface);border-top:1px solid color-mix(in srgb, var(--surface) 22%, transparent);margin-top:26px;padding-top:4px}
/* Issue #326: a value never breaks mid phrase. Until the copy column holds three
   across, each proof is its own row, the label beside the value or under it.
   max-content with a 100% cap, not nowrap: a value wraps only when it is wider
   than the whole row, so an owner's long one cannot run off the screen. */
.hero .trustbar .wrap{display:grid;grid-template-columns:minmax(0,1fr);padding:0;max-width:none;gap:0}
.hero .trustbar .tb-item{flex-direction:row;flex-wrap:wrap;align-items:center;column-gap:12px;min-width:0;padding:12px 0;border:0}
.hero .trustbar .tb-item strong{width:max-content;max-width:100%;color:var(--surface);font-size:24px;letter-spacing:-.02em}
.hero .trustbar .tb-item span{flex:1 1 7rem;color:var(--inverse);font-size:11px;letter-spacing:.06em}
.hero .trustbar .tb-item+.tb-item{border-top:1px solid color-mix(in srgb, var(--surface) 22%, transparent)}
.hero .trustbar .tb-item[data-span="row"]{grid-column:1/-1;border-left:0;padding-left:0}
.hero.promise .vis-wrap{margin-top:28px}
.hero.promise .visual.photo{border-radius:calc(var(--radius) + 8px) calc(var(--radius) + 8px) 0 0}
/* The badge: the trade word and the town on a rotated disc, the one place the
   theme shouts. Ink on surface, the body pair. */
.stamp{position:absolute;left:-10px;top:-30px;z-index:2;width:112px;height:112px;border-radius:50%;background:var(--surface);color:var(--ink);border:4px dashed var(--accent);display:grid;place-items:center;text-align:center;padding:12px;${heading};font-size:13px;line-height:1.1;letter-spacing:-.01em;transform:rotate(-12deg);box-shadow:0 10px 30px rgba(0,0,0,.35)}
.stamp small{display:block;font-family:${t.font.body};font-weight:600;font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:var(--ink-muted);margin-top:4px}
/* Rail header: the call button keeps the accent, in a pill, with a keyline. */
body[data-header="rail"] .hcall{background:var(--accent);color:var(--accent-ink);border-radius:999px;box-shadow:0 0 0 1.5px color-mix(in srgb, var(--surface) 55%, transparent)}
body[data-header="rail"] .bmark{box-shadow:0 0 0 2px var(--surface)}
/* Photo cards with the price in the footer. */
.k-services .items.cards li{display:flex;flex-direction:column;border:0;padding:24px 22px 22px;border-radius:calc(var(--radius) + 2px)}
.k-services .items.cards h3{display:flex;flex-direction:column;flex:1 1 auto}
.k-services .items.cards h3 .meta{order:3;margin-top:auto;padding-top:14px;font-size:15px;letter-spacing:0;text-transform:none;font-family:${t.font.body};font-weight:800}
.k-services .items.cards li p{flex:0 0 auto}
/* The price board as a dark board with dashed rows, the mockup's
   "know the price before we knock". Marks in surface, prose in inverse on ink. */
.priceboard.dark{background:var(--ink);color:var(--surface);border-radius:calc(var(--radius) + 6px);padding:26px 24px}
.priceboard.dark>h3,.priceboard.dark .p-label,.priceboard.dark .p-range,.priceboard.dark .drivers h3{color:var(--surface)}
.priceboard.dark .p-includes,.priceboard.dark .p-range span,.priceboard.dark .plain li{color:var(--inverse)}
.priceboard.dark .plain li::before{background:var(--surface)}
.priceboard.dark .prices tr,.priceboard.dark .prices th,.priceboard.dark .prices td{border-color:color-mix(in srgb, var(--surface) 28%, transparent);border-bottom-style:dashed}
.priceboard.dark .p-range{color:var(--surface)}
/* The closing band and the bar in the mockup's weight. */
.band.final .btn.solid{box-shadow:0 0 0 2px var(--accent-ink), var(--sh-raised)}
.callbar a{${heading};font-size:19px}
@media (min-width:760px){
  .hero.promise .grid{grid-template-columns:1.1fr .9fr;align-items:end;column-gap:40px}
  .hero.promise .vis-wrap{margin-top:0;align-self:end}
  .hero.promise .visual.photo{aspect-ratio:4/5;max-height:560px}
  .hero .trustbar .tb-item strong{font-size:28px}
  .stamp{left:-34px;top:48px;width:132px;height:132px;font-size:15px}
}
/* Three across. Each cell starts at its value's width (min-content, the labels
   wrap) and shares what is left; one that does not fit takes the next row. */
@media (min-width:960px){
  .hero .trustbar .wrap{display:flex;flex-wrap:wrap}
  .hero .trustbar .tb-item{flex:1 1 auto;width:min-content;max-width:100%;flex-direction:column;flex-wrap:nowrap;align-items:stretch;justify-content:flex-start;padding:14px 12px 14px 0}
  .hero .trustbar .tb-item span{flex:0 0 auto}
  .hero .trustbar .tb-item+.tb-item{border-top:0;border-left:1px solid color-mix(in srgb, var(--surface) 22%, transparent);padding-left:12px}
  .hero .trustbar .tb-item[data-span="row"]{flex-basis:100%;border-left:0;padding-left:0}
}
@media (min-width:1040px){.hero.promise .grid{align-items:end}}
`;

  const bleed = `
/* Manor, direction B: the photo runs to the edge beside a solid copy panel. */
/* The hero keeps its full screen minimum on a phone (docs/05 6.1): the bar's
   fold clearance depends on it. Only the padding goes, the panels carry it. */
.hero.bleed{padding:0}
.hero.bleed>.wrap{max-width:none;padding:0;display:grid;grid-template-columns:1fr}
.hero.bleed .hero-copy{padding:calc(var(--band-y) * .8 + var(--edge-h)) 20px var(--band-y);order:1}
.hero.bleed .vis-wrap{order:0}
.hero.bleed .visual.photo{aspect-ratio:4/3;border-radius:0}
.hero.bleed .visual.tplate{border-radius:0;min-height:260px}
.hero.bleed h1{max-width:18ch}
.hero.bleed .lead{color:var(--surface)}
.hero.bleed .btn.solid{border-radius:var(--radius)}
/* No photograph, on a phone: the copy comes before the plate (docs/05 7.0).
   With no photo slot the wrap is as tall as the hero's min-height, so the copy
   keeps its own height and the plate's row takes the rest. */
@media (max-width:759px){
  .hero.bleed:has(.visual.tplate) .vis-wrap{order:2}
  .hero.bleed.lean>.wrap{grid-template-rows:auto 1fr}
  .hero.bleed.lean .vis-wrap{display:flex;flex-direction:column}
  .hero.bleed.lean .visual{flex:1 1 auto;margin:0}
}
/* The thin trust band under the hero: surface-alt (white on cream), serif values. */
.trustbar{background:var(--surface-alt);color:var(--ink);border-bottom:1px solid var(--line)}
.trustbar .wrap{grid-template-columns:1fr 1fr}
.tb-item strong{color:var(--ink);font-size:22px;letter-spacing:-.01em}
.tb-item span{color:var(--ink-muted);text-transform:none;letter-spacing:0;font-size:13px}
.tb-item:nth-child(even){border-left-color:var(--line)}
.tb-item:nth-child(n+3){border-top-color:var(--line)}
.trustbar a:focus-visible{outline-color:var(--accent)}
.band.final a:focus-visible{outline-color:var(--accent-ink)}
/* Cards with a hairline and a price footer; the price sits on a rule. */
.items.cards li{display:flex;flex-direction:column;padding:26px 24px 20px;box-shadow:0 0 0 1px var(--line)}
.band.alt .items.cards li{box-shadow:0 0 0 1px var(--line)}
.items.cards h3{display:flex;flex-direction:column;flex:1 1 auto}
.items.cards h3 .meta{order:3;margin-top:auto;padding-top:14px;border-top:1px solid var(--line);font-family:${t.font.body};font-size:14px;letter-spacing:.02em;text-transform:none;color:var(--ink);font-weight:700}
.items.cards li p{flex:0 0 auto}
/* Prices in the serif, set large. */
.prices .p-range{font-size:var(--f-h2);font-weight:600}
.callbar a{${heading};font-size:17px}
@media (min-width:760px){
  .hero.bleed>.wrap{grid-template-columns:minmax(0,1fr) minmax(0,1fr);min-height:calc(100vh - var(--callbar-h));min-height:calc(100svh - var(--callbar-h))}
  .hero.bleed .hero-copy{order:0;padding:calc(var(--band-y) + var(--edge-h)) 40px var(--band-y) max(20px, calc(50vw - 570px));align-self:center}
  .hero.bleed .vis-wrap{order:1;display:flex}
  .hero.bleed .visual.photo{aspect-ratio:auto;width:100%;min-height:100%}
  .hero.bleed .visual.tplate{min-height:100%;width:100%}
  .trustbar .wrap{display:flex}
  .tb-item{flex:1 1 0;padding:22px 24px 22px 0}
  .tb-item+.tb-item{border-left-color:var(--line);padding-left:24px}
}
@media (min-width:760px) and (max-width:1039px){.hero.bleed>.wrap{min-height:0}}
`;

  const offer = `
/* Bulletin, direction C: the promise ribbon, the coupon over the photo, the stats strip. */
.hero.offer{padding-top:calc(var(--band-y) * .8 + var(--edge-h))}
.hero.offer h1{font-size:clamp(40px, 10vw, 72px);line-height:.95;letter-spacing:0}
.hero.offer .vis-wrap{margin-top:28px}
.hero.offer .visual.photo{border-radius:var(--radius)}
/* The coupon slot. Empty, it draws nothing and the hero holds its layout. */
.offer-slot:empty{display:none}
.hero.offer .offer-slot{position:relative;z-index:2;margin:-56px 12px 0}
.hero.offer .coupon{margin:0}
/* The stats strip: the trust bar on ink, marks in surface, labels in inverse. */
.trustbar{background:var(--ink);color:var(--surface);border-top:1px solid color-mix(in srgb, var(--surface) 22%, transparent)}
.tb-item strong{color:var(--surface);font-size:26px;letter-spacing:-.01em}
/* Issue #778: at 26px a license number filled its half cell on a narrow phone,
   and wrapped once a wider fallback font drew it. */
@media (max-width:374px){.tb-item strong{font-size:22px}}
.tb-item span{color:var(--inverse)}
.tb-item:nth-child(even){border-left-color:color-mix(in srgb, var(--surface) 22%, transparent)}
.tb-item:nth-child(n+3){border-top-color:color-mix(in srgb, var(--surface) 22%, transparent)}
.trustbar a:focus-visible{outline-color:var(--surface)}
/* The header: the number set large beside a split tile. */
.hcall{${heading};font-size:18px;letter-spacing:.01em}
/* Numbered services in the condensed face. */
.items.numbered .num{width:44px;height:44px;min-width:44px;display:flex;align-items:center;justify-content:center;background:var(--surface-alt);color:var(--accent);border-radius:var(--radius);font-size:18px}
.band.invert .items.numbered .num{background:var(--surface);color:var(--ink)}
.items.numbered li{border-bottom:2px solid var(--surface-alt);padding-bottom:16px}
.band.alt .items.numbered li{border-bottom-color:var(--surface)}
.band.invert .items.numbered li{border-bottom-color:color-mix(in srgb, var(--surface) 22%, transparent)}
/* The price board as dashed offer cards, the amount set large in the accent. */
.priceboard .prices{display:block;border:0}
.priceboard .prices tbody{display:grid;grid-template-columns:1fr;gap:14px;border:0}
.priceboard .prices tr{display:flex;flex-direction:column;padding:20px;border:2px dashed var(--line);border-radius:var(--radius);background:var(--surface)}
.band.alt .priceboard .prices tr{background:var(--surface)}
.band.invert .priceboard .prices tr{background:var(--surface);border-color:transparent}
.band.invert .priceboard .p-label,.band.invert .priceboard .p-range{color:var(--ink)}
.band.invert .priceboard .p-includes,.band.invert .priceboard .p-range span{color:var(--ink-muted)}
.priceboard .prices th,.priceboard .prices td{display:block;width:auto;padding:0;border:0}
.priceboard .prices td{order:-1;margin:0 0 8px}
.priceboard .prices .p-range{${heading};font-size:40px;line-height:1;color:var(--accent);white-space:normal}
.priceboard .p-range span{font-size:15px;font-family:${t.font.body};color:var(--ink-muted)}
.priceboard .p-label{${heading};font-size:var(--f-h3);letter-spacing:.01em}
.priceboard .pricing{grid-template-columns:1fr}
.callbar a{${heading};font-size:20px;letter-spacing:.02em}
@media (min-width:760px){
  .hero.offer .grid{grid-template-columns:1.1fr .9fr;align-items:center;column-gap:40px}
  .hero.offer .vis-wrap{margin-top:0;padding-bottom:40px}
  .hero.offer .visual.photo{aspect-ratio:4/5;max-height:560px}
  .hero.offer .offer-slot{position:absolute;left:-36px;right:auto;bottom:0;margin:0;width:min(380px, calc(100% + 20px))}
  .priceboard .prices{display:block}
  .priceboard .prices tbody{grid-template-columns:repeat(3,1fr)}
  .priceboard .pricing{grid-template-columns:1fr;gap:var(--gap)}
  .priceboard .drivers .plain{grid-template-columns:repeat(3,1fr)}
}
`;

  return common + { promise, bleed, offer }[d.hero];
}

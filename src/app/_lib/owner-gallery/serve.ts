import { loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { loadProspect, loadProspectVertical } from "@/app/_lib/sites/store";
import { ownerRenderOf } from "@/app/_lib/photos/promote";
import { photoTablesFor, reviewTablesFor } from "@/app/_lib/photos/wiring";
import { checkGalleryCaption } from "@/lib/pipeline/gallery-caption";
import { PACK_IDS, type PackId } from "@/lib/industry/packs";
import { OWNER_GALLERY_CSS, ownerGalleryHtml, type OwnerGalleryRenderPair } from "@/lib/render/owner-gallery";
import type { OwnerGalleryTable } from "@/lib/providers/db/types";
import type { BusinessFacts } from "@/lib/schemas/site";
import { heldMediaIds } from "@/app/_lib/takedown/holds";
import { ownerGalleryAvailable, ownerGalleryStore, packTakesPairs, usableHalf, type GalleryPhotoTables } from "./store";

/**
 * Issue #66: the owner's before and after gallery, drawn into a page as it is
 * served (ADR-0040). A stored page never carries it, so a pair the owner
 * takes off, a photo withdrawn, a grant revoked or a plan that no longer
 * carries the gallery is off the site on the next request, with no
 * regenerate. Every serve path (the preview, the owner's publish view and the
 * published site) runs this, as it runs the offer banner. Any failed read
 * serves the page unchanged: the stored page, with today's one pair block.
 *
 * Every rule `./store.ts` holds at save is read again here, per pair, against
 * the rows as they stand: this tenant's approved owner upload, sent for the
 * right half, under a live grant, the pair floor, and the caption against the
 * record. A pair that fails any of them is left out; the rest draw.
 *
 * Issue #257: a pair with a held photo (a take-down request named it, or ops
 * held it) is left out too, until ops removes or restores the photo. Half a
 * pair never draws, so the whole pair drops, as for a withdrawn half.
 */

export interface GalleryServeDeps {
  readonly store: () => OwnerGalleryTable;
  readonly tables: () => Pick<GalleryPhotoTables, "ownerMedia" | "sitePhotoGrants">;
  readonly subscription: (slug: string) => Promise<Pick<SubscriptionRecord, "state" | "tier">>;
  readonly record: (slug: string) => Promise<{ facts: BusinessFacts; packId?: PackId } | null>;
  /** Issue #257: the ids held on this tenant. Omitted, none are. */
  readonly held?: (slug: string) => Promise<ReadonlySet<string>>;
}

const isPackId = (v: string | null): v is PackId => v !== null && (PACK_IDS as readonly string[]).includes(v);

export const defaultGalleryServeDeps: GalleryServeDeps = {
  store: ownerGalleryStore,
  tables: () => {
    const photos = photoTablesFor();
    return { ownerMedia: photos.ownerMedia, sitePhotoGrants: photos.sitePhotoGrants };
  },
  subscription: loadSubscription,
  record: async (slug) => {
    const [prospect, vertical] = await Promise.all([loadProspect(slug), loadProspectVertical(slug)]);
    if (!prospect) return null;
    return { facts: prospect.facts, ...(isPackId(vertical) ? { packId: vertical } : {}) };
  },
  held: (slug) => heldMediaIds(slug),
};

/** For /account's view, the same tables the serve path reads, plus the approved list. */
export function galleryPhotoTables(): GalleryPhotoTables {
  const photos = photoTablesFor();
  return { ownerMedia: photos.ownerMedia, sitePhotoGrants: photos.sitePhotoGrants, ownerReview: reviewTablesFor().ownerReview };
}

/** The pairs that draw on this tenant's pages right now, in the owner's order. Empty when none. Never throws. */
export async function galleryPairsFor(slug: string, now: Date = new Date(), deps: GalleryServeDeps = defaultGalleryServeDeps): Promise<OwnerGalleryRenderPair[]> {
  try {
    const rows = await deps.store().list(slug);
    if (rows.length === 0) return [];
    if (!ownerGalleryAvailable(await deps.subscription(slug))) return [];
    const record = await deps.record(slug);
    if (!record?.packId || !packTakesPairs(record.packId)) return [];
    const tables = deps.tables();
    const held = deps.held ? await deps.held(slug) : new Set<string>();
    const out: OwnerGalleryRenderPair[] = [];
    for (const row of rows) {
      if (held.has(row.beforeMediaId) || held.has(row.afterMediaId)) continue;
      if (!checkGalleryCaption(row.caption, record.facts, record.packId, now).ok) continue;
      const before = await usableHalf(slug, row.beforeMediaId, "job_before", record.packId, tables);
      const after = before ? await usableHalf(slug, row.afterMediaId, "job_after", record.packId, tables) : null;
      if (!before || !after) continue;
      out.push({ before: ownerRenderOf(before, "job_before"), after: ownerRenderOf(after, "job_after"), caption: row.caption });
    }
    return out;
  } catch {
    return [];
  }
}

const GALLERY_BAND = '<section id="gallery" ';
const BAND_HEAD = '<div class="band-head">';

/** The index just past the `</div>` that closes the `<div` opening at `from`, or -1. */
function closingDivEnd(html: string, from: number): number {
  const tag = /<div\b|<\/div>/g;
  tag.lastIndex = from;
  let depth = 0;
  for (let m = tag.exec(html); m; m = tag.exec(html)) {
    depth += m[0] === "</div>" ? -1 : 1;
    if (depth === 0) return m.index + m[0].length;
  }
  return -1;
}

const ESC: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
/** Compared as the page carries it: escaped, trimmed, case and spacing folded. */
const fold = (escaped: string) => escaped.trim().toLowerCase().replace(/\s+/g, " ");
const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!);

/**
 * The band's confirmed jobs list (`<ul class="jobs">`), kept under the pairs,
 * or nothing. A job card whose caption a drawn pair already shows is left
 * out, as the renderer drops the card its own pair stands for, so no line
 * reads twice. A list left empty goes with it.
 */
function jobsListIn(body: string, pairs: readonly OwnerGalleryRenderPair[]): string {
  const start = body.indexOf('<ul class="jobs">');
  if (start < 0) return "";
  const end = body.indexOf("</ul>", start);
  if (end < 0) return "";
  const shown = new Set(pairs.map((p) => fold(escape(p.caption))));
  const cards = (body.slice(start, end).match(/<li class="jobcard">[\s\S]*?<\/li>/g) ?? []).filter((li) => {
    const caption = /<strong>([\s\S]*?)<\/strong>/.exec(li)?.[1];
    return caption === undefined || !shown.has(fold(caption));
  });
  return cards.length === 0 ? "" : `<ul class="jobs">${cards.join("")}</ul>`;
}

/**
 * The stored page's own placed pair (the operator's promote, ADR-0019
 * decision 7), kept first and as it was drawn, so a photo the promote told
 * the owner is up stays up (INV-2, B5; the compliance review of #66, finding
 * 2). Left out only when the owner has paired either of its photos, which
 * then shows in the owner's pair with the owner's caption.
 */
function storedPairIn(body: string, pairs: readonly OwnerGalleryRenderPair[]): string {
  const figure = /<figure class="job filled">[\s\S]*?<\/figure>/.exec(body)?.[0];
  if (!figure) return "";
  const owned = new Set(pairs.flatMap((p) => [p.before.mediaId, p.after.mediaId]));
  const ids = [...figure.matchAll(/\/_media\/([0-9a-z-]{1,64})\//g)].map((m) => m[1] as string);
  return ids.some((id) => owned.has(id)) ? "" : figure;
}

/**
 * The page with each gallery band's body replaced by the owner's pairs, and
 * the gallery rules at the end of the head. The band keeps its own id,
 * classes (and so its tone), heading and lead. A page with no gallery band, or
 * nothing to draw, is returned as it came.
 */
export function withOwnerGallery(html: string, pairs: readonly OwnerGalleryRenderPair[]): string {
  if (pairs.length === 0) return html;
  const headEnd = html.indexOf("</head>");
  if (headEnd < 0) return html;
  let out = "";
  let cursor = 0;
  let drew = false;
  for (let start = html.indexOf(GALLERY_BAND); start >= 0; start = html.indexOf(GALLERY_BAND, cursor)) {
    const end = html.indexOf("</section>", start);
    const head = html.indexOf(BAND_HEAD, start);
    const headClose = head < 0 || head > end ? -1 : closingDivEnd(html, head);
    if (end < 0 || headClose < 0 || headClose > end) break;
    const body = html.slice(headClose, end);
    const gallery = ownerGalleryHtml(pairs, jobsListIn(body, pairs), storedPairIn(body, pairs));
    if (!gallery) break;
    out += `${html.slice(cursor, headClose)}
      <div class="band-body">${gallery}</div>
    </div>
  `;
    cursor = end;
    drew = true;
  }
  if (!drew) return html;
  out += html.slice(cursor);
  const at = out.indexOf("</head>");
  return `${out.slice(0, at)}<style>${OWNER_GALLERY_CSS}</style>\n${out.slice(at)}`;
}

/**
 * An added gallery band goes in front of whichever of these comes first on the
 * page, else at the end of `<main>`: reviews and every band a pack's home order
 * puts after it, so the gallery keeps its place when reviews is left out (#763).
 */
const ADD_BEFORE = ["reviews", "warranty", "pricing", "financing", "process", "service_area", "new_patient", "booking", "fees", "faq", "cta"].map((kind) => `<section id="${kind}" `);
const ACCENT_BAR = '<span class="bar" aria-hidden="true"></span>';

/**
 * The home page with an empty gallery band added, for `withOwnerGallery` to
 * fill, or null when the page has nowhere to put one. Issue #66 (the read-only
 * review of 2026-11-15): a record with no confirmed gallery job has no gallery
 * band (`requiredHomeSections`, #225), so a Growth or Command owner's pairs had
 * nowhere to draw. The band is the renderer's own markup, `band` in
 * `src/lib/render/html.ts`, so the theme styles it as any gallery band; its
 * tone is the opposite of the band before it, so two tinted bands never touch.
 * The heading says what the pairs are, and nothing else: no lead, no claim.
 */
function withGalleryBand(html: string): string | null {
  const main = html.indexOf('<main id="main">');
  const mainEnd = html.indexOf("</main>");
  if (main < 0 || mainEnd < 0) return null;
  const at = Math.min(mainEnd, ...ADD_BEFORE.map((m) => html.indexOf(m, main)).filter((i) => i >= 0));
  const prev = html.lastIndexOf("<section ", at - 1);
  const prevClass = prev > main ? (/class="([^"]*)"/.exec(html.slice(prev, html.indexOf(">", prev)))?.[1] ?? "") : "";
  const tone = /\b(alt|invert)\b/.test(prevClass) ? "" : " alt";
  const rule = html.includes(`${BAND_HEAD}\n      ${ACCENT_BAR}`) ? ACCENT_BAR : "";
  const band = `${GALLERY_BAND}class="band k-gallery${tone}">
    <div class="wrap">
      ${BAND_HEAD}
      ${rule}
      <h2>Before and after</h2>
      </div>
    </div>
  </section>`;
  return `${html.slice(0, at)}${band}${html.slice(at)}`;
}

/**
 * The home page with the owner's pairs in a gallery band it did not have, or
 * the page unchanged. Added only when there are pairs to draw and at least one
 * draws, so an empty band is never left behind.
 */
function withAddedOwnerGallery(html: string, pairs: readonly OwnerGalleryRenderPair[]): string {
  if (pairs.length === 0) return html;
  const banded = withGalleryBand(html);
  if (banded === null) return html;
  const out = withOwnerGallery(banded, pairs);
  return out === banded ? html : out;
}

/** The page with this tenant's owner gallery, or the page unchanged. */
export async function serveWithOwnerGallery(html: string, slug: string, now: Date = new Date(), deps: GalleryServeDeps = defaultGalleryServeDeps): Promise<string> {
  if (!html.includes(GALLERY_BAND)) return html;
  return withOwnerGallery(html, await galleryPairsFor(slug, now, deps));
}

/**
 * `serveWithOwnerGallery` for a page at `path`. The home page ("/") of a
 * Growth or Command owner (active or past due) with pairs that draw gets a
 * gallery band even when the stored page has none, because the record has no
 * confirmed gallery job (`requiredHomeSections` with `ownerGalleryPairs`).
 * Every other page, Foundation, and an owner with no pairs are exactly
 * `serveWithOwnerGallery`: `galleryPairsFor` holds the plan and pair rules.
 */
export async function serveWithOwnerGalleryAt(html: string, slug: string, path: string, now: Date = new Date(), deps: GalleryServeDeps = defaultGalleryServeDeps): Promise<string> {
  if (html.includes(GALLERY_BAND) || path !== "/") return serveWithOwnerGallery(html, slug, now, deps);
  return withAddedOwnerGallery(html, await galleryPairsFor(slug, now, deps));
}

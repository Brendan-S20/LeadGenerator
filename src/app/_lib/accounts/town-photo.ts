import { photoTablesFor, reviewTablesFor } from "@/app/_lib/photos/wiring";
import { ownerRenderOf } from "@/app/_lib/photos/promote";
import { heldMediaIds } from "@/app/_lib/takedown/holds";
import type { GalleryPhotoTables } from "@/app/_lib/owner-gallery/store";
import { isGalleryId } from "@/lib/providers/db/owner-gallery";
import type { OwnerMediaRow } from "@/lib/providers/db/types";
import { ownerPicture } from "@/lib/render/html";
import type { TownPhotoOption } from "./town-evidence-copy";
import { TOWN_PAGE_PREFIX, TOWN_PHOTO_MARK } from "@/lib/seo/town-evidence";

/**
 * Issue #487: a photo from the town, on that town's page.
 *
 * The owner picks one of their own photos already approved for the site; only
 * its id is saved on the town's entry, which the owner confirms with the rest of
 * the entry (ADR-0041). The build writes a slot naming it into the stored town
 * page; the slot is filled as the page is served, like the before and after
 * gallery (ADR-0040), so a photo withdrawn,
 * a grant revoked or a take-down hold takes it off on the next request with no
 * rebuild. Every rule is checked again at serve: this tenant's owner upload,
 * approved, under a live grant, and not held. Any failed read serves the page
 * unchanged.
 */

export type TownPhotoTables = Pick<GalleryPhotoTables, "ownerMedia" | "sitePhotoGrants">;

/** This tenant's own approved upload under a live grant, else null. Never a reason. */
export async function usableTownPhoto(slug: string, mediaId: string, tables: TownPhotoTables): Promise<OwnerMediaRow | null> {
  if (!isGalleryId(mediaId)) return null;
  const row = await tables.ownerMedia.getById(slug, mediaId);
  if (!row || row.slug !== slug || row.license !== "owner_upload" || row.reviewStatus !== "approved") return null;
  const grant = await tables.sitePhotoGrants.getById(slug, row.consentGrantId);
  if (!grant || grant.slug !== slug || grant.revokedAt !== null) return null;
  return row;
}

export type TownPhotoChoice = TownPhotoOption;

/** The photos an owner may pick for a town: approved owner uploads under a live grant, not held, oldest first. */
export async function townPhotoChoices(
  slug: string,
  tables: GalleryPhotoTables,
  held: ReadonlySet<string> = new Set(),
): Promise<TownPhotoChoice[]> {
  const out: TownPhotoChoice[] = [];
  for (const row of await tables.ownerReview.listByStatus(slug, "approved")) {
    if (held.has(row.id) || !(await usableTownPhoto(slug, row.id, tables))) continue;
    out.push({ mediaId: row.id, alt: row.altText });
  }
  return out;
}

export function defaultTownPhotoTables(): GalleryPhotoTables {
  const photos = photoTablesFor();
  return { ownerMedia: photos.ownerMedia, sitePhotoGrants: photos.sitePhotoGrants, ownerReview: reviewTablesFor().ownerReview };
}

export interface TownPhotoServeDeps {
  readonly tables: () => TownPhotoTables;
  readonly held: (slug: string) => Promise<ReadonlySet<string>>;
}

export const defaultTownPhotoServeDeps: TownPhotoServeDeps = {
  tables: defaultTownPhotoTables,
  held: (slug) => heldMediaIds(slug),
};

const SIZES = "(min-width:820px) 780px, calc(100vw - 40px)";
const CSS = "<style>.town-photo{margin:0 auto;padding:24px 20px;max-width:820px}.town-photo picture,.town-photo img{display:block;width:100%;height:auto;border-radius:12px}.town-photo figcaption{margin-top:8px;font-size:14px;opacity:.8}</style>";

/** The page with its town photo slot taken out, so nothing of it is ever served. */
export function withoutTownPhotoSlot(html: string): string {
  return html.replace(new RegExp(TOWN_PHOTO_MARK.source, "g"), "");
}

/**
 * The slot filled with the photo. `townHtml` is the town name as the build
 * escaped it into the slot. The caption claims only where the photo is from,
 * which the owner attested when they picked it.
 */
export function withTownPhoto(html: string, row: OwnerMediaRow, townHtml: string): string {
  const photo = ownerRenderOf(row, "job_after");
  const figure = `<figure class="town-photo">${ownerPicture(photo, SIZES, false)}<figcaption>Photo from ${townHtml}</figcaption></figure>`;
  const filled = withoutTownPhotoSlot(html.replace(TOWN_PHOTO_MARK, () => figure));
  const head = filled.indexOf("</head>");
  return head < 0 ? filled : `${filled.slice(0, head)}${CSS}${filled.slice(head)}`;
}

/**
 * Serve path: fills the photo slot the stored, confirmed build wrote on a
 * `/areas/<town>` page. The photo id comes only from that stored page, never
 * from unconfirmed facts (ADR-0041). Never throws; on any failure the slot is
 * removed and the page served without a photo.
 */
export async function serveWithTownPhoto(html: string, slug: string, path: string, deps: TownPhotoServeDeps = defaultTownPhotoServeDeps): Promise<string> {
  const mark = TOWN_PHOTO_MARK.exec(html);
  if (!mark) return html;
  const bare = withoutTownPhotoSlot(html);
  if (!path.startsWith(TOWN_PAGE_PREFIX)) return bare;
  try {
    const [, mediaId, townHtml] = mark;
    if ((await deps.held(slug)).has(mediaId!)) return bare;
    const row = await usableTownPhoto(slug, mediaId!, deps.tables());
    return row ? withTownPhoto(html, row, townHtml!) : bare;
  } catch {
    return bare;
  }
}

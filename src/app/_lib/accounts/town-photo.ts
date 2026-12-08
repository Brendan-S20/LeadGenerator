import { loadProspect } from "@/app/_lib/sites/store";
import { photoTablesFor, reviewTablesFor } from "@/app/_lib/photos/wiring";
import { ownerRenderOf } from "@/app/_lib/photos/promote";
import { heldMediaIds } from "@/app/_lib/takedown/holds";
import type { GalleryPhotoTables } from "@/app/_lib/owner-gallery/store";
import { isGalleryId } from "@/lib/providers/db/owner-gallery";
import type { OwnerMediaRow } from "@/lib/providers/db/types";
import { ownerPicture } from "@/lib/render/html";
import type { BusinessFacts } from "@/lib/schemas/site";
import type { TownPhotoOption } from "./town-evidence-copy";
import { townOfPath, townSlug, TOWN_PAGE_PREFIX } from "@/lib/seo/town-evidence";

/**
 * Issue #487: a photo from the town, on that town's page.
 *
 * The owner picks one of their own photos already approved for the site; only
 * its id is saved on the town's entry. The page is drawn with it as it is
 * served, like the before and after gallery (ADR-0040), so a photo withdrawn,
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
  readonly facts: (slug: string) => Promise<BusinessFacts | null>;
  readonly held: (slug: string) => Promise<ReadonlySet<string>>;
}

export const defaultTownPhotoServeDeps: TownPhotoServeDeps = {
  tables: defaultTownPhotoTables,
  facts: async (slug) => (await loadProspect(slug))?.facts ?? null,
  held: (slug) => heldMediaIds(slug),
};

const SIZES = "(min-width:820px) 780px, calc(100vw - 40px)";
const ESC: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!);
const CSS = "<style>.town-photo{margin:0 auto;padding:24px 20px;max-width:820px}.town-photo picture,.town-photo img{display:block;width:100%;height:auto;border-radius:12px}.town-photo figcaption{margin-top:8px;font-size:14px;opacity:.8}</style>";

/** The town page with its photo drawn before the review band (or at the end of the main content). Unchanged when there is none to draw. */
export function withTownPhoto(html: string, row: OwnerMediaRow, town: string): string {
  const photo = ownerRenderOf(row, "job_after");
  const figure = `<figure class="town-photo">${ownerPicture(photo, SIZES, false)}<figcaption>A job in ${esc(town)}</figcaption></figure>`;
  const at = html.indexOf('<section id="reviews"');
  const end = at >= 0 ? at : html.indexOf("</main>");
  if (end < 0) return html;
  const withFigure = `${html.slice(0, end)}${figure}${html.slice(end)}`;
  const head = withFigure.indexOf("</head>");
  return head < 0 ? withFigure : `${withFigure.slice(0, head)}${CSS}${withFigure.slice(head)}`;
}

/** Serve path: draws the town's photo on its `/areas/<town>` page. Never throws. */
export async function serveWithTownPhoto(html: string, slug: string, path: string, deps: TownPhotoServeDeps = defaultTownPhotoServeDeps): Promise<string> {
  if (!path.startsWith(TOWN_PAGE_PREFIX)) return html;
  try {
    const facts = await deps.facts(slug);
    if (!facts || facts.sample === true) return html;
    const town = townOfPath(path, facts.serviceArea);
    if (town === undefined) return html;
    const mediaId = (facts.townEvidence ?? []).find((e) => townSlug(e.town) === townSlug(town))?.photo?.mediaId;
    if (!mediaId) return html;
    if ((await deps.held(slug)).has(mediaId)) return html;
    const row = await usableTownPhoto(slug, mediaId, deps.tables());
    return row ? withTownPhoto(html, row, town) : html;
  } catch {
    return html;
  }
}

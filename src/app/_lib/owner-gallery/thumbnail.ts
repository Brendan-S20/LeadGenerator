import { resolveOwnerVariant, type OwnerServeDeps, type ServableVariant } from "@/app/_lib/media/serve";
import { isGalleryId } from "@/lib/providers/db/owner-gallery";

/**
 * Issue #66: the signed-in owner's view of one of their own approved photos,
 * so they can pair it in /account. The 640 WebP variant approval already made,
 * read through the owner store; nothing is made or stored here.
 *
 * One predicate with the site: this is exactly `resolveOwnerVariant`, the
 * check every `/_media` owner photo passes (this tenant's owner upload,
 * approved, under a live grant of the same tenant, its master at the one
 * path 0012 allows), so a later tightening there reaches this view too
 * (docs/03, the compliance review of #66, answer (b)). The tenant is the
 * session's slug, never anything in the URL.
 */

export type OwnerThumbnailDeps = OwnerServeDeps;
export type OwnerThumbnailOutcome = ServableVariant;

export async function resolveOwnerGalleryThumbnail(sessionSlug: string, mediaId: unknown, deps: OwnerThumbnailDeps): Promise<OwnerThumbnailOutcome> {
  if (!isGalleryId(mediaId)) return { kind: "not_found" };
  try {
    return await resolveOwnerVariant(sessionSlug, { mediaId, width: 640, format: "webp" }, deps);
  } catch {
    return { kind: "unavailable" };
  }
}

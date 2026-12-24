import { isHealthPack } from "@/app/_lib/review-replies/drafts";
import { loadProspectVertical } from "@/app/_lib/sites/store";

/**
 * A health practice has no `site_reviews` (INV-12): it is not offered or
 * accepted at connect or turn-on, not synced, and not served. The one check for
 * all of those. A business with no recorded type is refused too, as it may be
 * one. A pack that cannot be read throws, so a caller never takes it as "not
 * health".
 */
export async function siteReviewsRefused(slug: string, packOf: (slug: string) => Promise<string | null> = loadProspectVertical): Promise<boolean> {
  const pack = await packOf(slug);
  return !pack || isHealthPack(pack);
}

import { mediaIdsIn } from "@/app/_lib/photos/promote";
import { galleryShowingFor } from "@/app/_lib/photos/wiring";
import { readServedSite, type ServedSite } from "@/app/_lib/sites/store";

/**
 * Whether the photo a withdraw would take down is on the customer's site right
 * now, for the /ops/uploads withdraw confirm (issue #66, the read-only review
 * of 2026-11-15). The owner's removal email (INV-2, B5) goes only for a photo
 * that was on the site: one the served pages draw, or one the owner's gallery
 * draws per request (G1, `galleryShowingIds`). So the confirm promises that
 * email only for `on_site`. `off_site` mentions no email. A read that throws is
 * `unknown`, and the page says it could not tell rather than promise either.
 * Read only, operator-only text.
 */

export type WithdrawPlacement = "on_site" | "off_site" | "unknown";

export interface WithdrawPlacementDeps {
  readonly readServed: (slug: string) => Promise<Pick<ServedSite, "pages"> | null>;
  /** The owner photo ids the gallery draws now. Absent, the gallery is not read. */
  readonly galleryShowing?: (slug: string) => Promise<ReadonlySet<string>>;
}

function defaultDeps(): WithdrawPlacementDeps {
  return { readServed: (slug) => readServedSite(slug), galleryShowing: galleryShowingFor() };
}

export async function withdrawPlacementForConfirm(
  slug: string,
  id: string,
  resolve: () => WithdrawPlacementDeps = defaultDeps,
): Promise<WithdrawPlacement> {
  try {
    const deps = resolve();
    const served = await deps.readServed(slug);
    if (served && mediaIdsIn(served.pages).has(id)) return "on_site";
    if (deps.galleryShowing && (await deps.galleryShowing(slug)).has(id)) return "on_site";
    return "off_site";
  } catch {
    return "unknown";
  }
}

/** The confirm page's line for each placement. Operator-only. */
export const WITHDRAW_PLACEMENT_LINE: Readonly<Record<WithdrawPlacement, string>> = {
  on_site:
    "This photo is on the customer's live site now. It comes off at once, and the owner is emailed that it is down (the promote's notice).",
  off_site:
    "This photo is not on the customer's site, so the site does not change. The stored photo is deleted and the row is marked withdrawn.",
  unknown:
    "Could not read the served site to check whether this photo is on it. If it is, it comes off at once and the owner is emailed that it is down.",
};

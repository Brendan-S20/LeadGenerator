import { requireOperator } from "@/app/_lib/ops/require-operator";
import { currentWriteSession } from "@/app/_lib/ops/write-session";
import { listOpsGalleryPairs } from "@/app/_lib/ops/owner-gallery";
import { collectDashboardNames } from "@/app/_lib/ops/business-names";
import { thumbnailDeps } from "@/app/_lib/photos/thumbnail";
import { firstParam } from "../media-review";
import { GalleryMediaView, parseGalleryFilter } from "../uploads-view";

export const dynamic = "force-dynamic";

/**
 * /ops/media/gallery (was /ops/gallery; issue #169). Issue #66: every owner
 * before and after pair and whether a visitor sees it now. Issue #171: shown
 * as side-by-side thumbnails with one review view. Read only; the withdraw
 * links go to the existing typed-slug confirm step for owner uploads.
 */
export default async function OpsGalleryPage({ searchParams }: { searchParams: Promise<{ status?: string | string[]; review?: string | string[] }> }) {
  await requireOperator();
  const q = await searchParams;
  const [rows, names, write] = await Promise.all([listOpsGalleryPairs(), collectDashboardNames(), currentWriteSession()]);
  let approvedThumbs = false;
  try {
    approvedThumbs = (await thumbnailDeps()) !== null;
  } catch {
    // No owner store in this process: cards show, pictures do not.
  }
  return (
    <GalleryMediaView
      rows={rows}
      filter={parseGalleryFilter(firstParam(q.status))}
      reviewId={firstParam(q.review) ?? null}
      names={names}
      approvedThumbs={approvedThumbs}
      write={write}
    />
  );
}

import { requireOperator } from "@/app/_lib/ops/require-operator";
import { listOpsGalleryPairs } from "@/app/_lib/ops/owner-gallery";
import { OpsGalleryView } from "@/app/control/ops/gallery/view";

/** /ops/media/gallery (was /ops/gallery; issue #169). Issue #66: every owner before and after pair and whether a visitor sees it now. Read only; this view changes nothing. */
export default async function OpsGalleryPage() {
  await requireOperator();
  return <OpsGalleryView rows={await listOpsGalleryPairs()} />;
}

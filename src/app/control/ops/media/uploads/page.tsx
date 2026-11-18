import { requireOperator } from "@/app/_lib/ops/require-operator";
import { currentWriteSession, opsSessionCookieValue } from "@/app/_lib/ops/write-session";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { loadUploadsForOps } from "@/app/_lib/ops/uploads";
import { listOpsGalleryPairs } from "@/app/_lib/ops/owner-gallery";
import { collectDashboardNames } from "@/app/_lib/ops/business-names";
import { canThumbnailPending, thumbnailDeps } from "@/app/_lib/photos/thumbnail";
import { approveBanner, approvePlacementLine, auditFailedBanner, withdrawBanner } from "@/app/control/ops/uploads/banners";
import { listOpsHolds } from "@/app/_lib/ops/takedowns";
import { firstParam } from "../media-review";
import { parseUploadFilter, UploadsMediaView, type WriteControls } from "../uploads-view";

export const dynamic = "force-dynamic";

/**
 * /ops/uploads. Owner photos waiting for review, and the approved ones, with the
 * write controls a named operator uses to act on them. ADR-0019 decision 6,
 * ADR-0022 decision 6b, INV-28 clause 5 amendment, INV-14 ruling 2026-09-25.
 *
 * Read for everyone signed in. A write-capable named operator (a session minted
 * by name plus that operator's own passphrase, not the shared `OPS_TOKEN`) also
 * gets the controls: approve a pending photo (an explicit confirm, because the
 * promote puts it live), reject a pending photo (a confirm page), withdraw an
 * approved one (a typed-slug confirm page, because it is a write on the
 * customer's own live site), each through
 * `POST /ops/uploads/act` (`act/route.ts`), which asserts write capability first
 * and is CSRF protected. A read-only session (the shared passphrase) sees the
 * same read-only view it always has: no forms, no buttons, and the write handler
 * refuses it regardless (mutation-proven in `act/route.test.ts`). Sending an
 * upload link starts here and confirms on `/ops/uploads/link` (issue #219).
 *
 * Issue #171: rebuilt as thumbnails with one review view (`../uploads-view.tsx`),
 * filtered by status (`?status=`, Pending by default), one photo opened with
 * `?review=<media id>`; every check and route below is unchanged.
 *
 * The console replaces `npm run photo-link`'s verbs; the same review, promote and
 * mint logic runs, unchanged, and the same action_log row on the site_photos
 * grant is written by the promote, plus one ops_audit row naming the operator.
 */

const PHOTO_MESSAGE: Readonly<Record<string, string>> = {
  not_wired: "Nothing was changed: the owner photo store is not wired in this process.",
  failed: "The action stopped with an error before it finished. Check the photo's status below; the operator audit row records what was done.",
};

type UploadsQuery = Partial<Record<"status" | "review" | "photo" | "approve" | "slot" | "placed" | "added" | "withdraw" | "audit" | "hold", string | string[]>>;

/** Issue #257: what "Hold this photo" did. Operator-only. */
const HOLD_MESSAGE: Readonly<Record<string, string>> = {
  held: "Held. The site shows a plain placeholder in its place from the next page view. Restore or remove it from the Work queue.",
  already: "That photo is already held.",
  not_found: "Nothing was held: that photo is not one of this business's photos.",
  need_reason: "Nothing was held: give a reason for the hold.",
  failed: "Nothing was held: the hold could not be saved (0067 not applied, or a write failed).",
};

export default async function OpsUploadsPage({ searchParams }: { searchParams: Promise<UploadsQuery> }) {
  await requireOperator();
  const q = await searchParams;
  const photo = firstParam(q.photo);
  const photoNote = typeof photo === "string" ? (PHOTO_MESSAGE[photo] ?? null) : null;
  // What an approve or withdraw actually did, from the promote's outcome
  // (`applyPhotoWrite`), so a recorded approval that is not on the site never
  // reads as success; what it placed (issue #66); and, after the outcome and
  // never instead of it, a write whose ops_audit row did not land.
  const approveNote = approveBanner(firstParam(q.approve));
  const placedNote = approvePlacementLine(q);
  const withdrawNote = withdrawBanner(firstParam(q.withdraw));
  const auditNote = auditFailedBanner(q.audit);
  const hold = firstParam(q.hold);
  const holdNote = typeof hold === "string" ? (HOLD_MESSAGE[hold] ?? null) : null;

  const [pending, approved, rejected, withdrawn, gallery, names] = await Promise.all([
    loadUploadsForOps("pending"),
    loadUploadsForOps("approved"),
    loadUploadsForOps("rejected"),
    loadUploadsForOps("withdrawn"),
    listOpsGalleryPairs().catch(() => []),
    collectDashboardNames(),
  ]);
  const session = await currentWriteSession();
  const cookieValue = session ? await opsSessionCookieValue() : null;
  const csrf = session && cookieValue ? opsCsrfToken(cookieValue) : null;
  const write: WriteControls | null = session && csrf ? { operator: session.operator, csrf } : null;

  let thumbs = { pending: false, approved: false };
  try {
    const deps = await thumbnailDeps();
    thumbs = { pending: deps !== null && canThumbnailPending(deps.bytes), approved: deps !== null };
  } catch {
    // No owner store in this process: cards show, pictures do not.
  }

  const banners = [
    photoNote ? { text: photoNote } : null,
    approveNote ? { text: placedNote ? `${approveNote} ${placedNote}` : approveNote } : null,
    withdrawNote ? { text: withdrawNote } : null,
    holdNote ? { text: holdNote } : null,
    auditNote ? { text: auditNote, bad: true } : null,
  ].filter((b): b is { text: string; bad?: boolean } => b !== null);

  return (
    <UploadsMediaView
      views={{ pending, approved, rejected, withdrawn }}
      filter={parseUploadFilter(firstParam(q.status))}
      reviewId={firstParam(q.review) ?? null}
      names={names}
      gallery={gallery}
      thumbs={thumbs}
      write={write}
      banners={banners}
      held={new Set((await listOpsHolds().catch(() => [])).filter((h) => h.releasedAt === null).map((h) => `${h.slug}/${h.mediaId}`))}
    />
  );
}

import { NextResponse, type NextRequest } from "next/server";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { resolveOwnerGalleryThumbnail, type OwnerThumbnailOutcome } from "@/app/_lib/owner-gallery/thumbnail";
import { placeholderVariant } from "@/app/_lib/media/placeholder";
import { heldMediaIds } from "@/app/_lib/takedown/holds";
import { ownerBytesFor, photoTablesFor } from "@/app/_lib/photos/wiring";
import { refusalBody } from "@/app/_lib/preview-gate";

/**
 * /account/gallery-photo/<media id>: one of the signed-in owner's own approved
 * photos, for pairing in the gallery section (issue #66). The session decides
 * the tenant; the URL names only the photo. GET only, writes nothing. Every
 * refusal is the plain 404, a storage failure is a 503, and every answer is
 * `no-store, private`, noindex and nosniff, with the bytes in the body: no
 * bucket URL, no redirect.
 *
 * Issue #257: a photo held on the owner's site shows here as the same plain
 * placeholder the site serves, with the same headers, until ops decides.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function headers(extra: Record<string, string> = {}): Headers {
  return new Headers({
    "cache-control": "no-store, private",
    "x-robots-tag": "noindex, nofollow",
    "x-content-type-options": "nosniff",
    ...extra,
  });
}

function refuse(): NextResponse {
  return new NextResponse(refusalBody(), { status: 404, headers: headers({ "content-type": "text/html; charset=utf-8" }) });
}

function answer(outcome: OwnerThumbnailOutcome): NextResponse {
  if (outcome.kind === "not_found") return refuse();
  if (outcome.kind === "unavailable") return new NextResponse(null, { status: 503, headers: headers({ "retry-after": "30" }) });
  const { contentType, bytes } = outcome.object;
  return new NextResponse(new Blob([new Uint8Array(bytes)], { type: contentType }), {
    status: 200,
    headers: headers({ "content-type": contentType, "content-length": String(bytes.length), "cross-origin-resource-policy": "same-origin" }),
  });
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ mediaId: string }> }): Promise<NextResponse> {
  const session = await currentSession();
  if (!session) return refuse();
  const { mediaId } = await params;
  if (typeof mediaId === "string" && (await heldMediaIds(session.slug)).has(mediaId)) return answer({ kind: "ok", object: placeholderVariant("webp") });
  try {
    const tables = photoTablesFor();
    return answer(await resolveOwnerGalleryThumbnail(session.slug, mediaId, { tables, bytes: ownerBytesFor() }));
  } catch {
    // No owner store wired in this process (files mode without the dev store).
    return refuse();
  }
}

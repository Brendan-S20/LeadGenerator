import { NextResponse, type NextRequest } from "next/server";
import { checkOperatorSession, OPS_SESSION_COOKIE } from "@/app/_lib/ops/gate";
import { operatorSessionIsLive } from "@/app/_lib/ops/require-operator";
import { resolveThumbnail, thumbnailDeps, type ThumbnailOutcome } from "@/app/_lib/photos/thumbnail";
import { refusalBody } from "@/app/_lib/preview-gate";

/**
 * /ops/uploads/<slug>/<media id>: one owner photo's thumbnail for the
 * operator's review. ADR-0019 decision 6, INV-28, sprint 2026-09-25-s.
 *
 * A route handler, so no ops layout runs in front of it: it checks the
 * operator session itself, in its first statement, before any read (INV-28
 * clause 3, scan clause c). GET only; it writes nothing (clause 5). Every
 * refusal is the same 404 as the rest of the back house (ADR-0008's posture),
 * a storage failure is a 503, and every answer is `no-store, private`,
 * noindex and nosniff. The bytes are the response body, from the owner store
 * through `resolveThumbnail` (`src/app/_lib/photos/thumbnail.ts`); there is
 * no bucket URL and no redirect on any path.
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

function answer(outcome: ThumbnailOutcome): NextResponse {
  if (outcome.kind === "not_found") return refuse();
  if (outcome.kind === "unavailable") return new NextResponse(null, { status: 503, headers: headers({ "retry-after": "30" }) });
  const { contentType, bytes } = outcome.object;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
  return new NextResponse(body, {
    status: 200,
    headers: headers({ "content-type": contentType, "content-length": String(bytes.length), "cross-origin-resource-policy": "same-origin" }),
  });
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string; mediaId: string }> },
): Promise<NextResponse> {
  const verdict = checkOperatorSession(req.cookies.get(OPS_SESSION_COOKIE)?.value ?? null);
  // The signature alone is not admission: a named session's row must be live
  // (not revoked, not expired, operator not disabled), as every page requires.
  if (!(await operatorSessionIsLive(verdict))) return refuse();

  const { slug, mediaId } = await params;
  let deps;
  try {
    deps = await thumbnailDeps();
  } catch {
    return answer({ kind: "unavailable" });
  }
  if (!deps) return refuse();
  try {
    return answer(await resolveThumbnail(slug, mediaId, deps));
  } catch {
    return answer({ kind: "unavailable" });
  }
}

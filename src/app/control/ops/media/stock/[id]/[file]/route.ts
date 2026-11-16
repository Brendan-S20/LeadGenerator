import { NextResponse, type NextRequest } from "next/server";
import { checkOperatorSession, OPS_SESSION_COOKIE } from "@/app/_lib/ops/gate";
import { operatorSessionIsLive } from "@/app/_lib/ops/require-operator";
import { resolveStockPreview, stockPreviewDeps, type StockPreviewOutcome } from "@/app/_lib/ops/stock-preview";
import { refusalBody } from "@/app/_lib/preview-gate";

/**
 * /ops/media/stock/<library id>/<640|1280|1920>.webp: one stock library
 * photo's stored rendition for the operator's review (issue #171). Built
 * like the owner photo thumbnail route (`/ops/uploads/<slug>/<id>`):
 *
 * A route handler, so no ops layout runs in front of it: it checks the
 * operator session itself, in its first statement, and that the session's
 * row is live in its second, before any read (INV-28 clause 3, scan clause
 * c). GET only; it writes nothing (clause 5). Every refusal is the same 404
 * as the rest of the back house, a storage failure is a 503, and every
 * answer is `no-store, private`, noindex, nosniff and same-origin only. The
 * bytes are the response body from our own private bucket
 * (`stock-preview.ts`); there is no bucket URL, no Pexels URL and no
 * redirect on any path.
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

function answer(outcome: StockPreviewOutcome): NextResponse {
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

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string; file: string }> }): Promise<NextResponse> {
  const verdict = checkOperatorSession(req.cookies.get(OPS_SESSION_COOKIE)?.value ?? null);
  // The signature alone is not admission: a named session's row must be live.
  if (!(await operatorSessionIsLive(verdict))) return refuse();

  const { id, file } = await params;
  let deps;
  try {
    deps = await stockPreviewDeps();
  } catch {
    return answer({ kind: "unavailable" });
  }
  if (!deps) return refuse();
  try {
    return answer(await resolveStockPreview(id, file, deps));
  } catch {
    return answer({ kind: "unavailable" });
  }
}

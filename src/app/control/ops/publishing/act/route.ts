import type { NextRequest } from "next/server";
import { requireWriteOperator } from "@/app/_lib/ops/require-operator";
import { checkLiveUrl } from "@/app/_lib/publish/live-check";
import { applyPublishWrite, defaultPublishWriteDeps, publishWriteRefusal } from "@/app/_lib/ops/publish-write";

/**
 * `POST /ops/publishing/act`, the operator's Publish and Take offline (issue
 * #98, the ADR-0034 amendment, INV-28 clause 5 allowlist), and (issue #257,
 * ADR-0034 decision 25) a take-down's Hold this photo, Restore and Decline.
 *
 * The FIRST action of every handler here is `requireWriteOperator()`: a live,
 * write-capable named operator session, or a 404. A read-only session is
 * refused before anything is read or written. The C4 scan
 * (`src/app/_lib/ops/inv28.test.ts`) allows this write route by name and
 * requires that first statement. CSRF, the typed-slug confirm and both verbs
 * live in `applyPublishWrite`, so this file stays the thin, scan-checkable
 * gate. GET is the same 404 as every other refusal.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** A publish renders and gates every page; well inside the act routes' limit. */
export const maxDuration = 60;

export async function POST(req: NextRequest): Promise<Response> {
  const gate = await requireWriteOperator();
  return applyPublishWrite(req, gate, { ...defaultPublishWriteDeps, liveCheck: (slug) => checkLiveUrl(slug) });
}

export async function GET(): Promise<Response> {
  await requireWriteOperator();
  return publishWriteRefusal();
}

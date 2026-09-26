import type { NextRequest } from "next/server";
import { requireWriteOperator } from "@/app/_lib/ops/require-operator";
import { applyPhotoWrite, photoWriteRefusal } from "@/app/_lib/ops/photo-write";

/**
 * `POST /ops/uploads/act`, the owner-photo console writes (ADR-0022 decision
 * 6b, INV-28 clause 5 amendment). The second console write control, replacing
 * `npm run photo-link`'s verbs: approve, reject, withdraw an uploaded owner
 * photo, and mint an upload link.
 *
 * The FIRST action of every handler here is `requireWriteOperator()`: a live,
 * write-capable named operator session, or a 404. A read-only `OPS_TOKEN`
 * session (and a revoked, expired or disabled one) is refused before anything is
 * read or written, and mutates nothing. This is the load-bearing gate, and it is
 * mutation-proven in `act/route.test.ts`. The C4 scan
 * (`src/app/_lib/ops/inv28.test.ts`) allows this one write route by name and
 * requires it to assert write capability first.
 *
 * The write itself, CSRF, the typed-slug confirm on withdraw, the plain confirm
 * on reject, the explicit confirm on approve, the reuse of the unchanged photo
 * review/promote/mint logic, and the dual ledger write (the promote's
 * action_log row plus one ops_audit row) live in `applyPhotoWrite`, so this file
 * stays the thin, scan-checkable gate. GET is the same 404 as every other
 * refusal, gated the same way, so it never confirms the path with a 405.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<Response> {
  const gate = await requireWriteOperator();
  return applyPhotoWrite(req, gate);
}

export async function GET(): Promise<Response> {
  await requireWriteOperator();
  return photoWriteRefusal();
}

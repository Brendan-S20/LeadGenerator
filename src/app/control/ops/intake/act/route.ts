import type { NextRequest } from "next/server";
import { requireWriteOperator } from "@/app/_lib/ops/require-operator";
import { applyIntakeWrite, intakeWriteRefusal } from "@/app/_lib/ops/intake-write";

/**
 * `POST /ops/intake/act` (issue #56): create a prospect from a /start request,
 * mint its preview link, and send the link to the requester. The FIRST action
 * of every handler is `requireWriteOperator()`: a live, write-capable named
 * operator session, or a 404. The write itself, CSRF (origin plus the
 * per-session token) and the ops_audit row live in `applyIntakeWrite`, so this
 * file stays the thin, scan-checkable gate. GET is the same 404 as every other
 * refusal.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<Response> {
  const gate = await requireWriteOperator();
  return applyIntakeWrite(req, gate);
}

export async function GET(): Promise<Response> {
  await requireWriteOperator();
  return intakeWriteRefusal();
}

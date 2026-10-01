import type { NextRequest } from "next/server";
import { requireWriteOperator } from "@/app/_lib/ops/require-operator";
import { applyPasswordChange, passwordChangeRefusal } from "@/app/_lib/ops/password-change";

/**
 * `POST /ops/account/act`, the signed-in operator's own password change
 * (ADR-0029 decision 8, Deploy A). One allowlisted write handler, the clause 5
 * addition the ADR names (INV-28 scan, `src/app/_lib/ops/inv28.test.ts`).
 *
 * The FIRST action of every handler here is `requireWriteOperator()`: a live,
 * write-capable named operator session, or a 404. A read-only `OPS_TOKEN`
 * session, and a revoked, expired or disabled one, is refused before anything
 * is read or written and changes nothing; `act/route.test.ts` proves it. The
 * write itself, CSRF, the reservation in gate state, the rules and the audit
 * row live in `applyPasswordChange`, so this file stays the thin,
 * scan-checkable gate. GET is the same 404 as every other refusal.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<Response> {
  const gate = await requireWriteOperator();
  return applyPasswordChange(req, gate);
}

export async function GET(): Promise<Response> {
  await requireWriteOperator();
  return passwordChangeRefusal();
}

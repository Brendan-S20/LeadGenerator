import type { NextRequest } from "next/server";
import { requireWriteOperator } from "@/app/_lib/ops/require-operator";
import { applyFactWrite, factEditRefusal } from "@/app/_lib/ops/fact-edit-write";

/**
 * `POST /ops/facts/act`, the fact edit console write (issue #99, ADR-0039,
 * INV-28 clause 5 allowlist).
 *
 * The FIRST action of every handler here is `requireWriteOperator()`: a live,
 * write-capable named operator session, or a 404. A read-only `OPS_TOKEN`
 * session is refused before anything is read or written. Mutation-proven in
 * `route.test.ts`; the C4 scan (`src/app/_lib/ops/inv28.test.ts`) allows this
 * route by name and requires the gate first.
 *
 * CSRF, the typed-slug confirm on an edit, the plain confirm on resolving a
 * report, and the ledger-then-facts order live in `applyFactWrite`. GET is the
 * same 404 as every refusal, gated the same way.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<Response> {
  const gate = await requireWriteOperator();
  return applyFactWrite(req, gate);
}

export async function GET(): Promise<Response> {
  await requireWriteOperator();
  return factEditRefusal();
}

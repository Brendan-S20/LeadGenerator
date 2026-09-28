import type { NextRequest } from "next/server";
import { requireWriteOperator } from "@/app/_lib/ops/require-operator";
import { applyGenerationWrite, generationWriteRefusal } from "@/app/_lib/ops/generation-write";

/**
 * `POST /ops/generation/act`, the generation console writes (ADR-0022 decision
 * 6c, INV-28 clause 5 amendment). The third console write control, replacing two
 * hand-run operator acts: regenerating a tenant's site, and clearing a
 * generation stuck in `qa_failed` (docs/11, the documented replacement for the
 * runbook SQL).
 *
 * The FIRST action of every handler here is `requireWriteOperator()`: a live,
 * write-capable named operator session, or a 404. A read-only `OPS_TOKEN`
 * session (and a revoked, expired or disabled one) is refused before anything is
 * read or written, and mutates nothing. This is the load-bearing gate, and it is
 * mutation-proven in `act/route.test.ts`. The C4 scan
 * (`src/app/_lib/ops/inv28.test.ts`) allows this one write route by name and
 * requires it to assert write capability first.
 *
 * The write itself, CSRF (origin plus the per-session token), the typed-slug
 * confirm on regenerate and the plain confirm on clear_failed, and the
 * candidate-then-swap regenerate (ADR-0023) live in `applyGenerationWrite`, so this file
 * stays the thin, scan-checkable gate. GET is the same 404 as every other
 * refusal, gated the same way, so it never confirms the path with a 405.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/**
 * ADR-0023, latency: a regenerate waits for its candidate (a full generation
 * on the API channel, ADR-0009's budget is 180 seconds at p95) before it
 * answers. A function killed at this limit writes nothing: the served site is
 * untouched and the spend goes unrecorded, which the ADR accepts. A first
 * generation that answers `pending` at 240 seconds is handed to `after()` by
 * `requestSite` (docs/03 INV-14, GP4a) and may finish its write and promote
 * inside the same limit.
 */
export const maxDuration = 300;

export async function POST(req: NextRequest): Promise<Response> {
  const gate = await requireWriteOperator();
  return applyGenerationWrite(req, gate);
}

export async function GET(): Promise<Response> {
  await requireWriteOperator();
  return generationWriteRefusal();
}

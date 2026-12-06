import type { NextRequest } from "next/server";
import { requireWriteOperator } from "@/app/_lib/ops/require-operator";
import { applyOfferWrite, offerWriteRefusal } from "@/app/_lib/ops/offer-write";

/**
 * `POST /ops/offers/act`, the offer takedown console write (issue #211, Terms
 * §5, INV-28 clause 5 allowlist).
 *
 * The FIRST action of every handler here is `requireWriteOperator()`: a live,
 * write-capable named operator session, or a 404. A read-only `OPS_TOKEN`
 * session is refused before anything is read or written. Mutation-proven in
 * `route.test.ts`; the C4 scan (`src/app/_lib/ops/inv28.test.ts`) allows this
 * route by name and requires the gate first.
 *
 * CSRF, the typed-slug confirm, the reason, the seen-offer check and the one
 * ops_audit row live in `applyOfferWrite`. GET is the same 404 as every
 * refusal, gated the same way.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<Response> {
  const gate = await requireWriteOperator();
  return applyOfferWrite(req, gate);
}

export async function GET(): Promise<Response> {
  await requireWriteOperator();
  return offerWriteRefusal();
}

import type { NextRequest } from "next/server";
import { requireWriteOperator } from "@/app/_lib/ops/require-operator";
import { applyStockWrite, stockWriteRefusal } from "@/app/_lib/ops/stock-write";

/**
 * `POST /ops/stock/act`, the stock library's console write (ADR-0022 decision
 * 6a, INV-28 clause 5 amendment). The first console write control, replacing the
 * review verbs of `npm run stock` (approve, reject, withdraw).
 *
 * The FIRST action of every handler here is `requireWriteOperator()`: a live,
 * write-capable named operator session, or a 404. A read-only `OPS_TOKEN`
 * session (and a revoked, expired or disabled one) is refused before anything is
 * read or written, and mutates nothing. This is the load-bearing gate, and it is
 * mutation-proven in `act/route.test.ts`. The C4 scan
 * (`src/app/_lib/ops/inv28.test.ts`) allows this one write route by name and
 * requires it to assert write capability first.
 *
 * The write itself, CSRF (origin plus a per-session token) and the destructive
 * confirm step live in `applyStockWrite`, so this file stays the thin,
 * scan-checkable gate. GET is the same 404 as every other refusal, gated the
 * same way, so it never confirms the path with a 405.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<Response> {
  const gate = await requireWriteOperator();
  return applyStockWrite(req, gate);
}

export async function GET(): Promise<Response> {
  await requireWriteOperator();
  return stockWriteRefusal();
}

import type { NextRequest } from "next/server";
import { requireWriteOperator } from "@/app/_lib/ops/require-operator";
import { applyCustomerWrite, customerWriteRefusal } from "@/app/_lib/ops/customer-write";

/**
 * `POST /ops/subscriptions/act`, the customer lifecycle console write (ADR-0022
 * decision 6d, INV-28 clause 5 amendment and the ruling of 2026-09-27, L1 to
 * L10): pause a subscription, cancel one, resend a sign-in link.
 *
 * The FIRST action of every handler here is `requireWriteOperator()`: a live,
 * write-capable named operator session, or a 404. A read-only `OPS_TOKEN`
 * session (and a revoked, expired or disabled one) is refused before anything
 * is read or written, calls no billing provider and sends nothing. This is the
 * load-bearing gate, mutation-proven in `act/route.test.ts`. The C4 scan
 * (`src/app/_lib/ops/inv28.test.ts`) allows this one write route by name and
 * requires it to assert write capability first.
 *
 * It lives under `/ops`, not `/api`: the operator session cookie is scoped to
 * `/ops`, the control-host middleware gates `/ops`, and the C4 scan walks
 * `src/app/control/ops`. An `/api` route would receive no session and sit
 * outside the scan.
 *
 * CSRF, the typed-slug and plain confirms, the preflight, the provider call,
 * the notice and the audit row live in `applyCustomerWrite`, so this file stays
 * the thin, scan-checkable gate. GET is the same 404 as every other refusal,
 * gated the same way, so it never confirms the path with a 405.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<Response> {
  const gate = await requireWriteOperator();
  return applyCustomerWrite(req, gate);
}

export async function GET(): Promise<Response> {
  await requireWriteOperator();
  return customerWriteRefusal();
}

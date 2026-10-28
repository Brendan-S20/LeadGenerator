import type { NextRequest } from "next/server";
import { requireWriteOperator } from "@/app/_lib/ops/require-operator";
import { applyDomainWrite, domainWriteRefusal } from "@/app/_lib/ops/domain-write";

/**
 * `POST /ops/domains/act`, an operator's Check again and Remove on a tenant's
 * own domain (issue #100, ADR-0030 as amended, INV-28 clause 5 amendment
 * 2026-10-28). `requireWriteOperator()` is the first statement: a read-only
 * session gets the 404 before anything is read, and Vercel is never called.
 * CSRF, the typed-domain confirm, the Vercel call and both ledgers live in
 * `applyDomainWrite`. GET is the same 404, gated the same way.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<Response> {
  const gate = await requireWriteOperator();
  return applyDomainWrite(req, gate);
}

export async function GET(): Promise<Response> {
  await requireWriteOperator();
  return domainWriteRefusal();
}

import type { NextRequest } from "next/server";
import { requireWriteOperator } from "@/app/_lib/ops/require-operator";
import { applyCatalogWrite, catalogWriteRefusal } from "@/app/_lib/ops/catalog-write";

/**
 * `POST /ops/shop/catalog/act`, an operator's edits to a tenant's product
 * catalog for onboarding help (issue #175, item 4). `requireWriteOperator()`
 * is the first statement: a read-only session gets the 404 before anything is
 * read. SHOP_ENABLED, CSRF, the slug check, the write and the ops_audit row
 * live in `applyCatalogWrite`. GET is the same 404, gated the same way.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<Response> {
  const gate = await requireWriteOperator();
  return applyCatalogWrite(req, gate);
}

export async function GET(): Promise<Response> {
  await requireWriteOperator();
  return catalogWriteRefusal();
}

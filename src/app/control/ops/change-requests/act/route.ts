import type { NextRequest } from "next/server";
import { requireWriteOperator } from "@/app/_lib/ops/require-operator";
import { applyChangeRequestWrite, changeRequestRefusal } from "@/app/_lib/ops/change-requests";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<Response> {
  const gate = await requireWriteOperator();
  return applyChangeRequestWrite(req, gate);
}

export async function GET(): Promise<Response> {
  await requireWriteOperator();
  return changeRequestRefusal();
}

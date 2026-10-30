import type { NextRequest } from "next/server";
import { requireWriteOperator } from "@/app/_lib/ops/require-operator";
import { applyCommandServiceWrite, commandRefusal } from "@/app/_lib/ops/command-service-write";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<Response> {
  const gate = await requireWriteOperator();
  return applyCommandServiceWrite(req, gate);
}

export async function GET(): Promise<Response> {
  await requireWriteOperator();
  return commandRefusal();
}

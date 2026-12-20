import type { NextRequest } from "next/server";
import { defaultIntakeRouteDeps, handleSuppressionIntake } from "./handler";

/** `POST /api/suppression/intake`: provider-agnostic bounce and complaint intake (issue #65). Off; contract in `./handler.ts`. */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<Response> {
  return handleSuppressionIntake(req, defaultIntakeRouteDeps());
}

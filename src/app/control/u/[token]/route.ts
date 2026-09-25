import type { NextRequest } from "next/server";
import { handlePhotoLinkRequest } from "@/app/_lib/photos/handler";
import { photoLinkDeps } from "@/app/_lib/photos/wiring";

/**
 * `/u/<token>` on the control host: the owner photo link. ADR-0019 decisions
 * 1 to 3, INV-1 (site_photos), INV-14 ruling 2026-09-25.
 *
 * A route handler rather than a page, so this one file owns every header
 * (no-store, noindex, no-referrer, a self-only CSP) and every form can post
 * back to the page's own URL without the token ever being written into the
 * document. The logic and its tests are in `src/app/_lib/photos/`; this file
 * only binds them to the request. It replaces the 0002-era stub page, whose
 * `capture` attribute hid the camera roll, and `src/app/api/photos`, which
 * sat under `/api/` where the middleware does not run and so answered on
 * every host.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string }> };

export async function GET(req: NextRequest, { params }: Params): Promise<Response> {
  return handlePhotoLinkRequest(req, (await params).token, photoLinkDeps);
}

export async function POST(req: NextRequest, { params }: Params): Promise<Response> {
  return handlePhotoLinkRequest(req, (await params).token, photoLinkDeps);
}

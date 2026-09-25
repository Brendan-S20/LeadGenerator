import type { NextRequest, NextResponse } from "next/server";
import { serveMedia } from "@/app/_lib/media/serve";

/**
 * `/_media/<tenant media id>/<width>.<format>` on a tenant host, reached only
 * as the middleware's rewrite to `/site/_media/...`. INV-29 S2, ADR-0020
 * decision 5.
 *
 * The folder is `%5Fmedia`, not `_media`: an App Router folder that starts
 * with an underscore is private and never routes, and `%5F` is how Next names
 * a URL segment that begins with one. A static segment outranks the site's
 * optional catch-all, so `/site/_media/...` lands here and never in
 * `site/[[...path]]`.
 *
 * Everything, the gate included, is in `serveMedia`
 * (`src/app/_lib/media/serve.ts`); this file binds it to the route. Node
 * runtime, because the bytes come from the storage provider over the
 * service-role key; `force-dynamic`, because every answer depends on the
 * cookie and on rows that a withdrawal changes.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ mediaId: string; file: string }> },
): Promise<NextResponse> {
  return serveMedia(req, await params);
}

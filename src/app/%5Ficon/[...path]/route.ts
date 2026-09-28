import { NextResponse, type NextRequest } from "next/server";
import { FAVICON_RESPONSE_HEADERS, faviconForPath } from "@/lib/design/favicon";

/**
 * `/_icon/v1/<theme>-<accent>-<initials>.svg` on every host. BACKLOG 10c.
 *
 * The folder is `%5Ficon` for the reason `%5Ffonts` is: an App Router folder
 * starting with an underscore is private and never routes, and `%5F` is how
 * Next names a segment that begins with one. The middleware passes exactly the
 * icon's shape straight through on every host (control, tenant preview, custom
 * domain) before the preview gate, with no rewrite, no tenant header and none
 * of the preview's no-store; any other path under `/_icon` is refused there and
 * never reaches here.
 *
 * What this answers: the SVG `faviconForPath` draws from the path alone
 * (`src/lib/design/favicon.ts`), with `FAVICON_RESPONSE_HEADERS`, or a bare
 * 404. The path carries a theme id, an accent id and up to two initials the
 * requester supplied, so the answer is identical on every host and says
 * nothing about whose site asked for it. Nothing is read from storage.
 */
export const runtime = "nodejs";

function notFound(): NextResponse {
  return new NextResponse("Not found\n", {
    status: 404,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
): Promise<NextResponse> {
  const { path } = await params;
  // Built from the route parameters, never from the request URL, so a query
  // string or an encoded separator can only make the match fail.
  const svg = faviconForPath(`/_icon/${path.join("/")}`);
  if (svg === null) return notFound();
  return new NextResponse(svg, { status: 200, headers: { ...FAVICON_RESPONSE_HEADERS } });
}

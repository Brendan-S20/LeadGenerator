import { NextResponse, type NextRequest } from "next/server";
import { FONT_RESPONSE_HEADERS, fontFileForPath } from "@/lib/design/fonts/serve";

/**
 * `/_fonts/<sha256>.woff2` on every host. INV-30 B3.
 *
 * The folder is `%5Ffonts`, not `_fonts`: an App Router folder that starts with
 * an underscore is private and never routes, and `%5F` is how Next names a URL
 * segment that begins with one (the same device as `site/%5Fmedia`). So the
 * browser path and the route path are the same, and the middleware passes
 * `/_fonts/<64 hex>.woff2` straight through on every host (control, tenant
 * preview, custom domain) before the preview gate, with no rewrite and no
 * tenant header. Any other path under `/_fonts` is refused in the middleware
 * and never reaches here.
 *
 * What this answers, and nothing else: the bytes of one of the vendored theme
 * font files, found by the SHA-256 pinned in the design manifest and re-hashed
 * on first read (`fontFileForPath`). Everything else is a bare 404. The files
 * are public OFL fonts, so there is no share token and no tenant in the path:
 * a font request says nothing about whose site is being viewed.
 *
 * Node runtime, because `fontFileForPath` reads the file system. The files are
 * bundled with this function through `outputFileTracingIncludes` in
 * `next.config.ts`. `force-static` is not used: the answer depends only on the
 * path, and the long immutable cache header is what lets a browser and a CDN
 * keep it.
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
  { params }: { params: Promise<{ file: string }> },
): Promise<NextResponse> {
  const { file } = await params;
  // Built from the route parameter, never from the request URL, so a query
  // string or an encoded separator can only make the match fail.
  const bytes = fontFileForPath(`/_fonts/${file}`);
  if (bytes === null) return notFound();
  return new NextResponse(new Uint8Array(bytes), {
    status: 200,
    headers: { ...FONT_RESPONSE_HEADERS, "content-length": String(bytes.length) },
  });
}

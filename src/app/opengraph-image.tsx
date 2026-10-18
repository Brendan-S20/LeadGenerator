import { ImageResponse } from "next/og";
import { MARK_HEIGHT, MARK_WIDTH, markDataUrl, OG_ALT, OG_LINE } from "./_lib/og";

/**
 * The link preview image for the control host (issue #26): 1200 x 630, the
 * CustomerReady mark over the approved line, in the product palette
 * (`./control/_components/product-surface`). Next wires it into `og:image`
 * for every page under the root layout. Tenant pages never use that layout
 * (the renderer is a route handler), and the middleware passes this path
 * through on the control host only, so a tenant host never shows our image.
 *
 * Built once at deploy: no request data is read, so Next renders it statically.
 *
 * Type: the landing's display face, Archivo, is vendored as woff2 only, and
 * the image renderer reads TTF, OTF or WOFF. The mark carries the wordmark as
 * drawn, and the line uses the renderer's built-in sans, which is close to
 * the system stack the landing's body copy uses.
 */

export const alt = OG_ALT;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** Product surface tokens, the same hex values as `--np-ink`, `--np-surface` and `--np-accent`. */
const INK = "#122019";
const SURFACE = "#FBFAF5";
const ACCENT = "#12684C";

const MARK_DRAWN_WIDTH = 860;

export default async function OpengraphImage(): Promise<ImageResponse> {
  const mark = await markDataUrl();
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "#FFFFFF" }}>
        <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={mark} width={MARK_DRAWN_WIDTH} height={Math.round((MARK_DRAWN_WIDTH * MARK_HEIGHT) / MARK_WIDTH)} alt="" />
        </div>
        <div style={{ height: 12, display: "flex", background: ACCENT }} />
        <div
          style={{
            height: 200,
            display: "flex",
            alignItems: "center",
            padding: "0 72px",
            background: INK,
            color: SURFACE,
            fontSize: 46,
            lineHeight: 1.25,
          }}
        >
          {OG_LINE}
        </div>
      </div>
    ),
    size,
  );
}

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FONT_FILES, FONT_LICENCES } from "./manifest";
import type { FontFile, FontLicence } from "./types";

/**
 * Resolves `/_fonts/<sha256>.woff2` to the vendored bytes. INV-30 B3 is the
 * platform's: it calls this from a Node runtime route (it reads the file
 * system, so it cannot run in Middleware) and sends FONT_RESPONSE_HEADERS.
 *
 * Only a hash in the manifest resolves. Anything else, including a path with
 * a directory in it, returns null, so the route can never be turned into a
 * file read of anything but these twenty files. The bytes are hashed again on
 * first read and a file that no longer matches its pin is refused, not served.
 *
 * The files live under src/lib/design/fonts, found from the process working
 * directory. On Vercel the route needs `outputFileTracingIncludes` covering
 * `./src/lib/design/fonts/**` so they are bundled with the function.
 */

export const FONT_DIR = join(process.cwd(), "src", "lib", "design", "fonts");

/**
 * The response headers B3 requires. The CORS header is not optional: the ops
 * site route serves its page with `Content-Security-Policy: sandbox`, which gives
 * the document an opaque origin, so even a same-host font is a cross-origin fetch.
 */
export const FONT_RESPONSE_HEADERS: Readonly<Record<string, string>> = {
  "Content-Type": "font/woff2",
  "Cache-Control": "public, max-age=31536000, immutable",
  "Access-Control-Allow-Origin": "*",
  "X-Content-Type-Options": "nosniff",
};

const BY_HASH = new Map<string, FontFile>(FONT_FILES.map((f) => [f.sha256, f]));
const cache = new Map<string, Buffer | null>();

/** The manifest entry for a hash, or undefined. */
export function fontEntry(hash: string): FontFile | undefined {
  return BY_HASH.get(hash);
}

/** The bytes for a manifest hash, or null for an unknown hash or a file that fails its pin. */
export function fontFileByHash(hash: string, dir: string = FONT_DIR): Buffer | null {
  if (!/^[0-9a-f]{64}$/.test(hash)) return null;
  const entry = BY_HASH.get(hash);
  if (!entry) return null;
  const key = `${dir}\u0000${hash}`;
  if (cache.has(key)) return cache.get(key)!;
  let bytes: Buffer | null;
  try {
    const read = readFileSync(join(dir, entry.path));
    bytes = createHash("sha256").update(read).digest("hex") === hash ? read : null;
  } catch {
    bytes = null;
  }
  cache.set(key, bytes);
  return bytes;
}

/**
 * The same, from a request path. Accepts exactly `/_fonts/<64 hex>.woff2` and
 * nothing else: no uppercase hex, no nested segment, no other extension.
 */
export function fontFileForPath(pathname: string, dir: string = FONT_DIR): Buffer | null {
  const m = /^\/_fonts\/([0-9a-f]{64})\.woff2$/.exec(pathname);
  return m ? fontFileByHash(m[1]!, dir) : null;
}

/** Each family's OFL.txt, for the export (B8). */
export function fontLicenceText(licence: FontLicence, dir: string = FONT_DIR): string {
  return readFileSync(join(dir, licence.path), "utf8");
}

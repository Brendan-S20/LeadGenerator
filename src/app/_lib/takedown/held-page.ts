import { PLACEHOLDER_ALT } from "@/app/_lib/media/placeholder";
import { heldMediaIds } from "./holds";

/**
 * Issue #257: on a page served while one of its photos is held, that
 * photo's `<img>` loads the plain placeholder (`/_media` decides), so its alt
 * must no longer describe the photo. Each `<img>` whose source names a held
 * id gets the neutral, empty alt (`PLACEHOLDER_ALT`); nothing else in the
 * page changes, and a page with no held photo is returned as it came.
 * Per response and never stored, like the gallery and the offer banner.
 */

const IMG = /<img\b[^>]*>/g;
const MEDIA = /\/_media\/([0-9a-z-]{1,64})\//;
const ALT = /\balt="[^"]*"/;

export function withHeldPhotos(html: string, held: ReadonlySet<string>): string {
  if (held.size === 0) return html;
  return html.replace(IMG, (tag) => {
    const id = MEDIA.exec(tag)?.[1];
    if (id === undefined || !held.has(id)) return tag;
    return ALT.test(tag) ? tag.replace(ALT, `alt="${PLACEHOLDER_ALT}"`) : tag.replace(/^<img\b/, `<img alt="${PLACEHOLDER_ALT}"`);
  });
}

/** The page with every held photo's alt made neutral. Never throws: a failed read is no holds. */
export async function serveWithHeldPhotos(html: string, slug: string, held: (slug: string) => Promise<ReadonlySet<string>> = heldMediaIds): Promise<string> {
  return withHeldPhotos(html, await held(slug));
}

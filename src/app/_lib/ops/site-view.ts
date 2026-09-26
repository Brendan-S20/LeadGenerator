import { readStoredSite, type StoreRoots } from "@/app/_lib/sites/store";
import { defaultOpsRoots, type OpsRoots } from "./roots";

/**
 * The read side of the operator's site view, `/ops/prospects/<slug>/site`.
 * Sprint 2026-09-24-n.
 *
 * Tenant preview hosts need a product domain that does not exist yet, so the
 * operator views a generated site from the control host instead. This module
 * decides what that route may serve; the route itself only gates and sets
 * headers.
 *
 * Read only, by construction: the one store call is `readStoredSite`, which
 * reads the finished site (`pages.json` plus `generation.json` in files mode,
 * the `ready` row in postgres mode) and writes nothing. It never calls
 * `requestSite` or anything that generates: a slug with no ready site is
 * reported as `no_site`, and the route says so in plain text. Viewing must
 * never mutate.
 *
 * Navigation. The stored documents are complete HTML whose internal links are
 * root-relative (`/about`). Served under the control host those would resolve
 * to `/about` on the control plane, not to this view. The fix chosen is
 * rewriting those hrefs at serve time, not an iframe wrapper: an iframe does
 * not change what a root-relative link resolves against (the frame's origin
 * is still the control host), and a `<base>` tag cannot re-root one either,
 * so an iframe would still need the same rewrite underneath it. Rewriting is
 * therefore the smallest change that works, and it is narrow: only an `href`
 * attribute whose path is exactly one of this site's stored page paths is
 * touched, keeping its fragment and query. Canonical links (absolute), the
 * claim link (absolute), `tel:`, `sms:`, `mailto:`, fragments and every other
 * byte of the document are the stored artifact as-is.
 *
 * Media. The stored document's stock and owner photos are `/_media/<id>/<W>.<fmt>`
 * URLs (ADR-0020 decision 5), which the middleware refuses on the control host
 * by construction, so they would show as broken images in the back office.
 * `rewriteMediaReferences` re-roots them to the operator-gated serve route,
 * `/ops/prospects/<slug>/site-media/<id>/<W>.<fmt>` (`site-media/.../route.ts`),
 * the same narrow way the hrefs are re-rooted: only `src` and `srcset`
 * attributes are touched, and inside them only `/_media/<id>/<W>.<fmt>` tokens,
 * so a srcset's width descriptors, its commas and every other byte stay as
 * stored. Nothing else in the document changes.
 */

/** Same rule the DISCOVER store and the prospect detail page apply. A slug is
 * checked before any store read, because in files mode it becomes a path. */
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

export type OpsSiteView =
  | { status: "invalid_slug" }
  | { status: "no_site"; slug: string }
  | { status: "no_page"; slug: string; path: string }
  | { status: "page"; slug: string; path: string; html: string };

/** The public path of the view for a slug, as the operator's browser sees it
 * on the control host (the middleware adds the `/control` prefix). */
export function opsSiteBase(slug: string): string {
  return `/ops/prospects/${slug}/site`;
}

/** The view's URL for one stored page path. `/` maps to the base itself, with
 * no trailing slash, because Next redirects a trailing slash away. */
export function opsSiteHref(slug: string, pagePath: string): string {
  const base = opsSiteBase(slug);
  return pagePath === "/" ? base : `${base}${pagePath}`;
}

/**
 * `href="/..."` or `href='/...'`, root-relative only: a second slash right
 * after the first would be protocol-relative, another host, and is left
 * alone. The leading whitespace keeps `data-href` and the like out.
 */
const ROOT_RELATIVE_HREF = /(\shref=)(["'])(\/(?!\/)[^"']*)\2/g;

/** Rewrites internal navigation to stay inside the view. Only hrefs naming a
 * stored page change; see the module comment. */
export function rewriteInternalLinks(html: string, slug: string, pagePaths: ReadonlySet<string>): string {
  return html.replace(ROOT_RELATIVE_HREF, (whole, attr: string, quote: string, target: string) => {
    const cut = target.search(/[?#]/);
    const path = cut === -1 ? target : target.slice(0, cut);
    const rest = cut === -1 ? "" : target.slice(cut);
    if (!pagePaths.has(path)) return whole;
    return `${attr}${quote}${opsSiteHref(slug, path)}${rest}${quote}`;
  });
}

/**
 * The operator-gated serve path for one media variant, the back-office
 * counterpart of the tenant host's `/_media/<id>/<file>`. `file` is
 * `<W>.<fmt>`, kept whole as one path segment.
 */
export function opsSiteMediaHref(slug: string, mediaId: string, file: string): string {
  return `${opsSiteBase(slug)}-media/${mediaId}/${file}`;
}

/**
 * `/_media/<mediaId>/<W>.<fmt>`, the exact shape the stock and owner bands
 * emit (ADR-0020 decision 5, `src/lib/photos/owner.ts`): a lowercase uuid,
 * then `640|1280|1920`, then `avif|webp`. A `src` holds one; a `srcset` holds
 * several, each followed by a width descriptor.
 */
const MEDIA_URL = /\/_media\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/(640|1280|1920)\.(avif|webp)/g;

/** `src="..."` or `srcset="..."`, the two attributes that carry a media URL. */
const SRC_OR_SRCSET = /(\s(?:src|srcset)=)(["'])([^"']*)\2/g;

/**
 * Rewrites the stored HTML's image references to the operator-gated media
 * route so photos load in the back office; see the module comment. Only `src`
 * and `srcset` attribute values change, and inside them only
 * `/_media/<id>/<W>.<fmt>` tokens. Everything else is byte-identical.
 */
export function rewriteMediaReferences(html: string, slug: string): string {
  return html.replace(SRC_OR_SRCSET, (whole, attr: string, quote: string, value: string) => {
    const rewritten = value.replace(MEDIA_URL, (_m, mediaId: string, width: string, format: string) =>
      opsSiteMediaHref(slug, mediaId, `${width}.${format}`),
    );
    return rewritten === value ? whole : `${attr}${quote}${rewritten}${quote}`;
  });
}

export async function loadOpsSitePage(
  slug: string,
  segments: readonly string[],
  roots: OpsRoots = defaultOpsRoots(),
): Promise<OpsSiteView> {
  if (!SLUG.test(slug)) return { status: "invalid_slug" };

  const storeRoots: StoreRoots = { prospectsRoot: roots.prospectsRoot, sitesRoot: roots.sitesRoot };
  const site = await readStoredSite(slug, storeRoots);
  if (!site) return { status: "no_site", slug };

  const path = `/${segments.join("/")}`;
  const html = Object.prototype.hasOwnProperty.call(site.pages, path) ? site.pages[path] : undefined;
  if (html === undefined) return { status: "no_page", slug, path };

  const relinked = rewriteInternalLinks(html, slug, new Set(Object.keys(site.pages)));
  return { status: "page", slug, path, html: rewriteMediaReferences(relinked, slug) };
}

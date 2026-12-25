import { DIRECTORY_BASE_PATH, DIRECTORY_DOMAIN } from "./brand";

/**
 * Issue #125: the directory's addresses. The app routes live under `/pros`;
 * on the directory's own domain the same pages serve without that prefix
 * (`/`, `/<trade>`, `/<trade>/<city>`, `/b/<slug>`). Edge-safe: strings only.
 *
 * Everything else in the code names a page by its `/pros` path. Only the two
 * functions that print an address, `directoryHref` and `directoryUrl`, drop it.
 */

const SEGMENT = "[a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?";
const PAGE_PATH = new RegExp(`^/(?:${SEGMENT}(?:/${SEGMENT})?)?$`);

/** Product pages the shared 404 page's header and footer link to. They live on the control host only. */
const PRODUCT_PATHS: readonly string[] = ["/account", "/samples", "/privacy", "/terms", "/start"];

export function isDirectoryHost(host: string): boolean {
  return host === DIRECTORY_DOMAIN;
}

export function isDirectoryWwwHost(host: string): boolean {
  return host === `www.${DIRECTORY_DOMAIN}`;
}

export function isProductPath(pathname: string): boolean {
  return PRODUCT_PATHS.includes(pathname);
}

/** The path below `/pros` ("/" for the home page), or null when the path is not a directory path. */
export function belowBase(pathname: string): string | null {
  if (pathname === DIRECTORY_BASE_PATH) return "/";
  if (!pathname.startsWith(`${DIRECTORY_BASE_PATH}/`)) return null;
  return pathname.slice(DIRECTORY_BASE_PATH.length);
}

/** The `/pros` path a directory-host path serves, or null when it has no directory page's shape. */
export function directoryRoute(pathname: string): string | null {
  if (!PAGE_PATH.test(pathname)) return null;
  return pathname === "/" ? DIRECTORY_BASE_PATH : `${DIRECTORY_BASE_PATH}${pathname}`;
}

/** A link to a `/pros` path as the host serving the page should print it. */
export function directoryHref(path: string, onDirectoryHost: boolean): string {
  return onDirectoryHost ? (belowBase(path) ?? path) : path;
}

/** The one canonical URL of a `/pros` path: always on the directory's domain, no trailing slash on the home page. */
export function directoryUrl(path: string): string {
  const below = belowBase(path);
  if (below === null) throw new Error(`directoryUrl needs a directory path, got ${path}`);
  return `https://${DIRECTORY_DOMAIN}${below === "/" ? "" : below}`;
}

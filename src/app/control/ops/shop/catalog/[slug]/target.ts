import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { currentWriteSession, opsSessionCookieValue } from "@/app/_lib/ops/write-session";
import type { CatalogTarget } from "@/app/control/account/shop/editor";

/**
 * The operator's form target for the catalog editor (issue #175): the named
 * write route, with the CSRF token only for a write-capable session. A
 * read-only session gets no token, and the editor renders no form.
 */
export async function opsCatalogTarget(slug: string): Promise<CatalogTarget> {
  const write = await currentWriteSession();
  const cookieValue = write ? await opsSessionCookieValue() : null;
  const csrf = write && cookieValue ? opsCsrfToken(cookieValue) : null;
  return { kind: "ops", path: "/ops/shop/catalog/act", csrf, slug, base: `/ops/shop/catalog/${slug}` };
}

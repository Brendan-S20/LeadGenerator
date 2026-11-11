import type { GalleryPhotoTables } from "@/app/_lib/owner-gallery/store";
import type { PackId } from "@/lib/industry/packs";
import { checkModelProductCopy, type ProductCopyReason } from "@/lib/pipeline/product-copy";
import type { BusinessFacts } from "@/lib/schemas/site";
import {
  CatalogError,
  isCatalogError,
  isCatalogId,
  validProductDraft,
  type Catalog,
  type CatalogAct,
  type CatalogProblem,
  type CatalogProduct,
  type CatalogStore,
  type ProductDraft,
} from "@/lib/providers/db/shop-catalog";
import { shopEnabled } from "./flag";

/**
 * Issue #175, Shop 2 of 8: the catalog as the owner's /account and the
 * operator's /ops edit it. The store keeps the rows (migration 0056); this
 * layer holds the rules that need more than the rows:
 *
 *   - SHOP_ENABLED. Off, every act refuses before it reads anything, and the
 *     views say "hidden" (owner) or "off" (ops).
 *   - Photos. A product photo is one of this tenant's own owner photos, approved
 *     by the operator's review, under a live site_photos grant: the same read
 *     the owner gallery uses (ADR-0019, `GalleryPhotoTables`). No new upload
 *     path; the owner sends photos through the photo link as today.
 *   - Copy. Owner-typed text is the owner's and saves as typed. A draft marked
 *     `copySource: "model"` must pass `checkModelProductCopy` (ADR-0003, INV-9,
 *     the banned phrases) against the confirmed record, or nothing is written.
 *
 * The tenant is always the caller's: the owner's session slug, or the slug
 * an operator opened in /ops. Never a form field on the owner's side.
 */

export type CatalogResult<T = void> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: CatalogProblem | "disabled" | "unavailable" | "model_copy"; readonly copy?: readonly ProductCopyReason[] };

export interface CatalogDeps {
  readonly store: CatalogStore | null;
  readonly enabled?: boolean;
}

export interface SaveDeps extends CatalogDeps {
  readonly photos: Pick<GalleryPhotoTables, "ownerMedia" | "sitePhotoGrants">;
  /** Needed only for model-written copy. */
  readonly record?: { readonly facts: BusinessFacts; readonly packId: PackId | null };
  readonly now?: Date;
}

export type CatalogRefusal = Extract<CatalogResult, { ok: false }>["reason"];

const refuse = (reason: CatalogRefusal): { readonly ok: false; readonly reason: CatalogRefusal } => ({ ok: false, reason });

async function guarded<T>(deps: CatalogDeps, run: (store: CatalogStore) => Promise<T>): Promise<CatalogResult<T>> {
  if (!(deps.enabled ?? shopEnabled())) return refuse("disabled");
  if (!deps.store) return refuse("unavailable");
  try {
    return { ok: true, value: await run(deps.store) };
  } catch (error) {
    if (isCatalogError(error)) return refuse(error.problem);
    throw error;
  }
}

/** True when the photo may sit on this tenant's product: its own approved owner upload under a live grant. */
export async function usableProductPhoto(slug: string, mediaId: string, tables: SaveDeps["photos"]): Promise<boolean> {
  if (!isCatalogId(mediaId)) return false;
  const row = await tables.ownerMedia.getById(slug, mediaId);
  if (!row || row.slug !== slug || row.license !== "owner_upload" || row.reviewStatus !== "approved") return false;
  const grant = await tables.sitePhotoGrants.getById(slug, row.consentGrantId);
  return grant !== null && grant.revokedAt === null;
}

export interface PickablePhoto {
  readonly mediaId: string;
  readonly alt: string;
  readonly width: number;
  readonly height: number;
}

/** The tenant's approved owner photos under a live grant, oldest first, for the editor's picker. */
export async function pickablePhotos(slug: string, tables: GalleryPhotoTables): Promise<PickablePhoto[]> {
  const out: PickablePhoto[] = [];
  for (const row of await tables.ownerReview.listByStatus(slug, "approved")) {
    if (row.license !== "owner_upload") continue;
    const grant = await tables.sitePhotoGrants.getById(slug, row.consentGrantId);
    if (!grant || grant.revokedAt !== null) continue;
    out.push({ mediaId: row.id, alt: row.altText, width: row.width, height: row.height });
  }
  return out;
}

export async function saveProduct(slug: string, draft: ProductDraft, act: CatalogAct, deps: SaveDeps): Promise<CatalogResult<CatalogProduct>> {
  if (!(deps.enabled ?? shopEnabled())) return refuse("disabled");
  if (!deps.store) return refuse("unavailable");
  let valid: ProductDraft;
  try {
    valid = validProductDraft(draft);
  } catch (error) {
    if (isCatalogError(error)) return refuse(error.problem);
    throw error;
  }
  if (valid.copySource === "model") {
    if (!deps.record) return refuse("model_copy");
    const check = checkModelProductCopy(`${valid.name}\n${valid.description}`, deps.record.facts, deps.record.packId ?? undefined, deps.now);
    if (!check.ok) return { ok: false, reason: "model_copy", copy: check.reasons };
  }
  for (const mediaId of valid.photoMediaIds) {
    if (!(await usableProductPhoto(slug, mediaId, deps.photos))) return refuse("photos");
  }
  return guarded(deps, (store) => store.saveProduct(slug, valid, act));
}

export async function setProductFlags(slug: string, productId: string, flags: { readonly hidden?: boolean; readonly soldOut?: boolean }, act: CatalogAct, deps: CatalogDeps): Promise<CatalogResult<CatalogProduct>> {
  return guarded(deps, (store) => store.setProductFlags(slug, productId, flags, act));
}

export async function removeProduct(slug: string, productId: string, deps: CatalogDeps): Promise<CatalogResult> {
  return guarded(deps, async (store) => {
    await store.removeProduct(slug, productId);
  });
}

/** One step up or down in a list of ids. Unchanged at either end. */
export function moved(ids: readonly string[], id: string, direction: "up" | "down"): string[] | null {
  const i = ids.indexOf(id);
  if (i < 0) return null;
  const j = direction === "up" ? i - 1 : i + 1;
  if (j < 0 || j >= ids.length) return [...ids];
  const next = [...ids];
  [next[i], next[j]] = [next[j]!, next[i]!];
  return next;
}

export async function moveProduct(slug: string, productId: string, direction: "up" | "down", deps: CatalogDeps): Promise<CatalogResult> {
  return guarded(deps, async (store) => {
    const ids = moved((await store.catalog(slug)).products.map((p) => p.id), productId, direction);
    if (!ids) throw new CatalogError("not_found");
    await store.reorderProducts(slug, ids);
  });
}

export async function saveCategory(slug: string, category: { readonly id?: string; readonly name: string }, deps: CatalogDeps): Promise<CatalogResult> {
  return guarded(deps, async (store) => {
    await store.saveCategory(slug, category);
  });
}

export async function moveCategory(slug: string, categoryId: string, direction: "up" | "down", deps: CatalogDeps): Promise<CatalogResult> {
  return guarded(deps, async (store) => {
    const ids = moved((await store.catalog(slug)).categories.map((c) => c.id), categoryId, direction);
    if (!ids) throw new CatalogError("not_found");
    await store.reorderCategories(slug, ids);
  });
}

export async function removeCategory(slug: string, categoryId: string, deps: CatalogDeps): Promise<CatalogResult> {
  return guarded(deps, async (store) => {
    await store.removeCategory(slug, categoryId);
  });
}

export type CatalogView = { readonly kind: "hidden" } | { readonly kind: "unavailable" } | { readonly kind: "ready"; readonly catalog: Catalog };

/** What the editor shows. Off: `hidden`, read nothing. A failed read: `unavailable`. */
export async function catalogView(slug: string, deps: CatalogDeps): Promise<CatalogView> {
  if (!(deps.enabled ?? shopEnabled())) return { kind: "hidden" };
  if (!deps.store) return { kind: "unavailable" };
  try {
    return { kind: "ready", catalog: await deps.store.catalog(slug) };
  } catch {
    return { kind: "unavailable" };
  }
}

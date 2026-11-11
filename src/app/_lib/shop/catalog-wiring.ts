import { selectDataBackend } from "@/app/_lib/data-backend";
import { galleryPhotoTables } from "@/app/_lib/owner-gallery/serve";
import type { GalleryPhotoTables } from "@/app/_lib/owner-gallery/store";
import { memoryCatalogStore, type CatalogStore } from "@/lib/providers/db/shop-catalog";

/**
 * The catalog store for this process (issue #175). Null in postgres mode until
 * migration 0056 is approved and applied: `postgresCatalogStore` is written
 * and waits on that, the same posture as the Connect store (ADR-0051). Files
 * mode gets one in-memory store per process, for local runs only. With no
 * store, the editor shows its unavailable line and every act refuses.
 */

const KEY = Symbol.for("customerready.shop.catalog");
type Holder = { [KEY]?: CatalogStore };

let override: CatalogStore | null | undefined;
let photosOverride: GalleryPhotoTables | undefined;

export function appCatalogStore(): CatalogStore | null {
  if (override !== undefined) return override;
  if (selectDataBackend() === "postgres") return null;
  const holder = globalThis as Holder;
  holder[KEY] ??= memoryCatalogStore();
  return holder[KEY];
}

/** The owner photo reads a product photo is checked against: the gallery's (ADR-0019). */
export function appCatalogPhotos(): GalleryPhotoTables {
  return photosOverride ?? galleryPhotoTables();
}

/** Test hook. `undefined` restores the real store; null stands for "no store wired". */
export function setCatalogStoreForTests(store: CatalogStore | null | undefined): void {
  override = store;
}

/** Test hook. `undefined` restores the real tables. */
export function setCatalogPhotosForTests(tables: GalleryPhotoTables | undefined): void {
  photosOverride = tables;
}

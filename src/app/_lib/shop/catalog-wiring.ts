import { selectDataBackend } from "@/app/_lib/data-backend";
import { galleryPhotoTables } from "@/app/_lib/owner-gallery/serve";
import type { GalleryPhotoTables } from "@/app/_lib/owner-gallery/store";
import { memoryCatalogStore, type CatalogStore } from "@/lib/providers/db/shop-catalog";
import { postgresCatalogStore } from "@/lib/providers/db/shop-catalog-postgres";
import { shopEnabled } from "./flag";

/**
 * The catalog store for this process (issue #175). In postgres mode it exists
 * only while SHOP_ENABLED is on (tables: migration 0056); otherwise null, and
 * nothing reads or writes them. Files mode gets one in-memory store per
 * process, for local runs only. With no store, the editor shows its
 * unavailable line and every act refuses.
 */

const KEY = Symbol.for("customerready.shop.catalog");
type Holder = { [KEY]?: CatalogStore };

let database: CatalogStore | undefined;
let override: CatalogStore | null | undefined;
let photosOverride: GalleryPhotoTables | undefined;

export function appCatalogStore(): CatalogStore | null {
  if (override !== undefined) return override;
  if (selectDataBackend() === "postgres") return shopEnabled() ? (database ??= postgresCatalogStore()) : null;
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

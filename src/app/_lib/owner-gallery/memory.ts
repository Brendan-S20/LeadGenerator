import type { OwnerGalleryTable } from "@/lib/providers/db";
import { fakeOwnerGallery } from "@/lib/providers/db/owner-gallery-fake";

/**
 * The files backend's gallery pairs: the fake Db's table over one in-process
 * map, keyed by slug, as the offer banner's memory store. A local server
 * forgets pairs on restart; the photos they name stay in the photo state.
 */

const bySlug = (slug: string) => ({ id: slug });
const build = () => fakeOwnerGallery({ tenantOrThrow: (_op, slug) => bySlug(slug), tenantBySlug: bySlug, slugOf: (id) => id }).ownerGallery;

let table: OwnerGalleryTable = build();
let installed: OwnerGalleryTable | null = null;

export function memoryOwnerGallery(): OwnerGalleryTable {
  return installed ?? table;
}

export function installMemoryOwnerGalleryForTests(store: OwnerGalleryTable | null): void {
  installed = store;
  table = build();
}

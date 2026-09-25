/**
 * The keyless owner photo fake: the same boundary as the live owner store,
 * writing to a Map instead of the `owner-photos` bucket. For tests and the
 * platform track's handler tests; nothing survives the process, so no
 * persisting caller may use it outside a test (a media row whose master died
 * with the process is the failure the store exists to prevent). There is no
 * `fromEnv` selector that falls back to it (ADR-0021 decision 5).
 *
 * Parity with `supabaseOwnerBytesStore` where a caller can tell: the same
 * checks and refusals in the same order (both run `renderOwnerMaster` and
 * `renderOwnerVariants`), the same results, the same never-overwrite rule
 * (identical bytes at a path are a repeat and pass; different bytes are
 * `conflict`), the same tenant fence on `read`, `readThumbnail` and `remove`, and the same
 * write order (the master on `put`; variants widths ascending, AVIF then
 * WebP, on `writeVariants`).
 */

import { StorageError } from "./errors";
import { checkRef, OWNER_MAX_MASTER_BYTES, renderOwnerMaster, renderOwnerThumbnail, renderOwnerVariants, sha256Hex, type OwnerRendition } from "./owner-reencode";
import { ownerObjectPaths, parseOwnerVariantPath } from "./paths";
import type { OwnerBytesStore, OwnerPhotoPut, OwnerPhotoRef, OwnerPhotoStored, OwnerVariantsWritten, StockVariantObject } from "./types";

const SCOPE = { scope: "owner" as const };

export interface StoredOwnerObject {
  readonly contentType: OwnerRendition["contentType"];
  readonly bytes: Uint8Array;
}

export interface FakeOwnerBytesStore extends OwnerBytesStore {
  /** Every stored object by path (`owner-photos/<tenant>/<media>/<file>`), in write order. */
  readonly objects: ReadonlyMap<string, StoredOwnerObject>;
  /** A stored object's bytes, copied, or null. */
  get(path: string): Uint8Array | null;
  /** Puts that resolved. */
  readonly puts: number;
}

export function fakeOwnerBytesStore(): FakeOwnerBytesStore {
  const objects = new Map<string, StoredOwnerObject>();
  let puts = 0;

  function refuseConflict(rendition: OwnerRendition): void {
    const existing = objects.get(rendition.path);
    if (existing && sha256Hex(existing.bytes) !== sha256Hex(rendition.bytes)) {
      throw new StorageError("conflict", `An object is already stored at the ${rendition.name} path with different bytes; nothing is overwritten.`, SCOPE);
    }
  }

  function store(rendition: OwnerRendition): void {
    if (!objects.has(rendition.path)) objects.set(rendition.path, { contentType: rendition.contentType, bytes: new Uint8Array(rendition.bytes) });
  }

  return {
    objects,
    get puts() {
      return puts;
    },
    get(path) {
      const found = objects.get(path);
      return found ? new Uint8Array(found.bytes) : null;
    },

    async put(args: OwnerPhotoPut): Promise<OwnerPhotoStored> {
      const master = await renderOwnerMaster(args);
      refuseConflict(master);
      store(master);
      puts += 1;
      return {
        storagePath: master.path,
        contentType: "image/jpeg",
        width: master.width,
        height: master.height,
        byteLength: master.bytes.length,
        sha256: sha256Hex(master.bytes),
      };
    },

    async writeVariants(ref: OwnerPhotoRef): Promise<OwnerVariantsWritten> {
      const { masterPath } = checkRef(ref);
      const master = objects.get(masterPath);
      if (!master) throw new StorageError("not_found", "No master is stored for that media id.", SCOPE);
      if (master.bytes.length > OWNER_MAX_MASTER_BYTES) throw new StorageError("too_large", "The stored master is larger than the store reads.", SCOPE);
      const { widths, renditions } = await renderOwnerVariants(ref, master.bytes);
      // Checked whole before the first write, as far as a Map allows.
      for (const v of renditions) refuseConflict(v);
      for (const v of renditions) store(v);
      return { widths, paths: renditions.map((v) => v.path) };
    },

    async read({ tenantId, path }: { tenantId: string; path: string }): Promise<StockVariantObject | null> {
      const parsed = parseOwnerVariantPath(path);
      if (!parsed) throw new StorageError("invalid_request", "Only an owner variant path can be read.", SCOPE);
      if (parsed.tenantId !== tenantId) throw new StorageError("invalid_request", "The path is not under this tenant.", SCOPE);
      const found = objects.get(path);
      return found ? { contentType: `image/${parsed.format}`, bytes: new Uint8Array(found.bytes) } : null;
    },

    async readThumbnail(ref: OwnerPhotoRef): Promise<StockVariantObject | null> {
      const { masterPath } = checkRef(ref);
      const master = objects.get(masterPath);
      if (!master) return null;
      if (master.bytes.length > OWNER_MAX_MASTER_BYTES) throw new StorageError("too_large", "The stored master is larger than the store reads.", SCOPE);
      return { contentType: "image/webp", bytes: await renderOwnerThumbnail(master.bytes) };
    },

    async remove(ref: OwnerPhotoRef): Promise<void> {
      const { tenantId, mediaId } = checkRef(ref);
      for (const path of ownerObjectPaths(tenantId, mediaId)) objects.delete(path);
    },
  };
}

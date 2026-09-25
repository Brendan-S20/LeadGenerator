/**
 * The live owner photo store: Supabase Storage's HTTP API over the private
 * `owner-photos` bucket, through the same client as the stock store
 * (`./http`: plain fetch, the service-role key from the db provider's
 * server-only config, retries with jitter, explicit deadlines, never an SDK).
 * ADR-0005, ADR-0019 decisions 3 and 7, the ADR-0021 discipline.
 *
 * SERVER ONLY. Importing this module evaluates `./http`, whose guard throws
 * in a browser before anything reads the key.
 *
 * Requests, every one under `owner-photos/<tenant id>/<media id>/`:
 *
 *   put            POST   .../master.jpg                 x-upsert: false
 *                  GET    .../master.jpg                 only on "already exists", to compare
 *   writeVariants  GET    .../master.jpg                 the stored master
 *                  POST   .../<640|1280|1920>.<avif|webp> each width the master reaches
 *   read           GET    .../<W>.<fmt>                  variant paths of this tenant only
 *   readThumbnail  GET    .../master.jpg                 downscaled in memory, nothing written
 *   remove         DELETE /storage/v1/object/owner-photos  {"prefixes": [the seven exact keys]}
 *
 * Never overwrites, exactly as the stock store: an object already at a key
 * passes only when its bytes are identical to this encode, else `conflict`.
 * Nothing about the photo is logged beyond closed names and numbers: no
 * tenant id, media id, path, size of the original or file name.
 *
 * Not exercised against a live project: the `owner-photos` bucket does not
 * exist yet. Request shapes are proven against a scripted `fetch` only
 * (`owner-supabase.test.ts`).
 */

import { StorageError } from "./errors";
import { REFUSALS, storageHttp, type StorageHttpOptions } from "./http";
import type { StorageLogRecord } from "./log";
import {
  checkRef,
  OWNER_MAX_MASTER_BYTES,
  renderOwnerMaster,
  renderOwnerThumbnail,
  renderOwnerVariants,
  sha256Hex,
  type OwnerRendition,
} from "./owner-reencode";
import { OWNER_PHOTOS_BUCKET, ownerObjectKey, ownerObjectPaths, parseOwnerVariantPath, variantName } from "./paths";
import type { OwnerBytesStore, OwnerPhotoPut, OwnerPhotoRef, OwnerPhotoStored, OwnerVariantsWritten, StockVariantObject } from "./types";

/** The object's own Cache-Control in Storage. Private bucket; nothing is served from Storage to a browser (ADR-0019 decision 3). */
export const OWNER_OBJECT_CACHE_CONTROL = "max-age=0";

export type SupabaseOwnerBytesOptions = StorageHttpOptions;

const SCOPE = { scope: "owner" as const };

/**
 * Builds the live owner store. Throws `StorageError` kind `not_configured`
 * before constructing anything when the env is missing or unsafe; makes no
 * request.
 */
export function supabaseOwnerBytesStore(options: SupabaseOwnerBytesOptions = {}): OwnerBytesStore {
  const http = storageHttp(OWNER_PHOTOS_BUCKET, "owner", options);

  async function logged<T>(op: StorageLogRecord["op"], run: () => Promise<T>, done: (value: T) => Partial<StorageLogRecord>): Promise<T> {
    const started = Date.now();
    try {
      const value = await run();
      http.log({ event: "storage.ok", op, ms: Date.now() - started, ...done(value) });
      return value;
    } catch (raw) {
      const error = raw instanceof StorageError ? raw : new StorageError("malformed_response", "Unexpected storage failure.", SCOPE);
      http.log({
        event: REFUSALS.has(error.kind) ? "storage.refused" : "storage.error",
        op,
        ms: Date.now() - started,
        errorKind: error.kind,
        ...(error.status !== null ? { status: error.status } : {}),
      });
      throw error;
    }
  }

  const upload = (rendition: OwnerRendition) =>
    http.upload({
      key: ownerObjectKey(rendition.path),
      path: rendition.path,
      rendition: rendition.name,
      contentType: rendition.contentType,
      cacheControl: OWNER_OBJECT_CACHE_CONTROL,
      bytes: rendition.bytes,
    });

  return {
    put(args: OwnerPhotoPut): Promise<OwnerPhotoStored> {
      return logged(
        "put",
        async () => {
          // Every check, the decode and the encode happen here, before any request.
          const master = await renderOwnerMaster(args);
          await upload(master);
          return {
            storagePath: master.path,
            contentType: "image/jpeg" as const,
            width: master.width,
            height: master.height,
            byteLength: master.bytes.length,
            sha256: sha256Hex(master.bytes),
          };
        },
        (stored) => ({ renditions: 1, bytes: stored.byteLength }),
      );
    },

    writeVariants(ref: OwnerPhotoRef): Promise<OwnerVariantsWritten> {
      return logged(
        "variants",
        async () => {
          const { masterPath } = checkRef(ref);
          const master = await http.get({ op: "variants", key: ownerObjectKey(masterPath), rendition: "master", maxBytes: OWNER_MAX_MASTER_BYTES });
          if (master === null) throw new StorageError("not_found", "No master is stored for that media id.", SCOPE);
          const { widths, renditions } = await renderOwnerVariants(ref, master);
          for (const rendition of renditions) await upload(rendition);
          return { widths, paths: renditions.map((r) => r.path), bytes: renditions.reduce((n, r) => n + r.bytes.length, 0) };
        },
        (written) => ({ renditions: written.paths.length, bytes: written.bytes }),
      ).then(({ widths, paths }) => ({ widths, paths }));
    },

    /**
     * One variant for serving. A 404 (no such object, or no bucket yet) is
     * null, so the route answers its own 404; every other failure throws.
     */
    async read({ tenantId, path }: { tenantId: string; path: string }): Promise<StockVariantObject | null> {
      const parsed = parseOwnerVariantPath(path);
      if (!parsed) throw new StorageError("invalid_request", "Only an owner variant path can be read.", SCOPE);
      if (parsed.tenantId !== tenantId) throw new StorageError("invalid_request", "The path is not under this tenant.", SCOPE);
      const bytes = await http.get({ op: "read", key: ownerObjectKey(path), rendition: variantName(parsed.width, parsed.format), maxBytes: OWNER_MAX_MASTER_BYTES });
      return bytes === null ? null : { contentType: `image/${parsed.format}`, bytes };
    },

    /**
     * The review thumbnail: one GET of this ref's own master, then a
     * downscale in memory. No request writes; a 404 is null.
     */
    readThumbnail(ref: OwnerPhotoRef): Promise<StockVariantObject | null> {
      return logged(
        "thumbnail",
        async () => {
          const { masterPath } = checkRef(ref);
          const master = await http.get({ op: "thumbnail", key: ownerObjectKey(masterPath), rendition: "master", maxBytes: OWNER_MAX_MASTER_BYTES });
          if (master === null) return null;
          return { contentType: "image/webp" as const, bytes: await renderOwnerThumbnail(master) };
        },
        (object) => (object ? { bytes: object.bytes.length } : {}),
      );
    },

    async remove(ref: OwnerPhotoRef): Promise<void> {
      await logged(
        "remove",
        async () => {
          const { tenantId, mediaId } = checkRef(ref);
          return http.remove(ownerObjectPaths(tenantId, mediaId).map(ownerObjectKey));
        },
        (deleted) => ({ renditions: deleted }),
      );
    },
  };
}

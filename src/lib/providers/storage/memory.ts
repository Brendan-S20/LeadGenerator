/**
 * The keyless fake: the same re-encode boundary as the live store, writing
 * to a Map instead of the bucket. For tests and dry runs; nothing survives
 * the process, so no persisting caller may use it outside a test (a library
 * row whose bytes died with the process is the failure `put` exists to
 * prevent).
 *
 * Parity with `supabaseStockBytesStore` where a caller can tell: the same
 * checks and refusals (it runs the same `renderStockRenditions`), the same
 * write order (variants, then the master), and the same never-overwrite rule
 * (identical bytes at a path are a repeat and pass; different bytes are
 * `conflict`). The one knob the live store has and this lacks is the Pexels
 * page prefix, so a test may put a record from the keyless fake provider.
 */

import { StorageError } from "./errors";
import { parseStockVariantPath, STOCK_PHOTOS_BUCKET } from "./paths";
import { renderStockRenditions, sameBytes } from "./reencode";
import { rejectedObjectPaths, runOrphanSweep, type SweepBucket, type SweepObject } from "./stock-hygiene";
import type { StockBytesHygiene, StockBytesPut, StockBytesStore, StockRendition, StockRenditionName } from "./types";

export interface StoredObject {
  readonly contentType: StockRendition["contentType"];
  readonly bytes: Uint8Array;
}

export interface FakeStockBytesStore extends StockBytesStore, StockBytesHygiene {
  /** Every stored object by path (`stock-photos/<id>/<file>`), in write order. */
  readonly objects: ReadonlyMap<string, StoredObject>;
  /** A stored object's bytes, copied, or null. */
  get(path: string): Uint8Array | null;
  /** Puts that resolved. */
  readonly puts: number;
  /** When each stored object was written, by path, epoch ms from `now`. */
  createdAt(path: string): number | null;
}

export interface FakeStockBytesOptions {
  /** When set, the page URL must start with it, as the live store requires Pexels'. */
  readonly pagePrefix?: string;
  /** The clock objects are stamped with, and the sweep's "now". Defaults to the real one. */
  readonly now?: () => Date;
  /**
   * Test knob: a `put` to this master path throws `upstream` when it reaches
   * this rendition, having written the ones before it in the live store's
   * order (variants, then the master), which is exactly the partial state
   * the orphan sweep exists for. Other paths put normally.
   */
  readonly failOn?: { readonly storagePath: string; readonly rendition: StockRenditionName };
}

export function fakeStockBytesStore(options: FakeStockBytesOptions = {}): FakeStockBytesStore {
  const objects = new Map<string, StoredObject>();
  const created = new Map<string, number>();
  const now = options.now ?? (() => new Date());
  let puts = 0;

  const prefix = `${STOCK_PHOTOS_BUCKET}/`;
  const bucket: SweepBucket = {
    async listDirectories(max) {
      const names = [...new Set([...objects.keys()].map((p) => p.slice(prefix.length).split("/")[0] as string))].sort();
      return { names: names.slice(0, max), truncated: names.length > max };
    },
    async listDirectory(id, max) {
      const out: SweepObject[] = [];
      for (const path of objects.keys()) {
        const rest = path.slice(prefix.length);
        if (!rest.startsWith(`${id}/`)) continue;
        const name = rest.slice(id.length + 1);
        out.push({ name: name.split("/")[0] as string, isFolder: name.includes("/"), createdAtMs: created.get(path) ?? null });
      }
      return out.length > max ? null : out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    },
    async removePaths(paths) {
      let n = 0;
      for (const path of paths) {
        if (objects.delete(path)) n += 1;
        created.delete(path);
      }
      return n;
    },
  };

  return {
    objects,
    get puts() {
      return puts;
    },
    get(path) {
      const found = objects.get(path);
      return found ? new Uint8Array(found.bytes) : null;
    },
    createdAt(path) {
      return created.get(path) ?? null;
    },
    async put(args: StockBytesPut) {
      const renditions = await renderStockRenditions(args, options.pagePrefix !== undefined ? { pagePrefix: options.pagePrefix } : {});
      // Checked whole before the first write, as far as a Map allows: a
      // conflicting path anywhere refuses the put with nothing written.
      for (const rendition of renditions) {
        const existing = objects.get(rendition.path);
        if (existing && !sameBytes(existing.bytes, rendition.bytes)) {
          throw new StorageError("conflict", `An object is already stored at the ${rendition.name} path with different bytes; nothing is overwritten.`);
        }
      }
      for (const rendition of renditions) {
        if (options.failOn?.storagePath === args.storagePath && options.failOn.rendition === rendition.name) {
          throw new StorageError("upstream", "Storage kept answering 5xx.");
        }
        if (!objects.has(rendition.path)) {
          objects.set(rendition.path, { contentType: rendition.contentType, bytes: new Uint8Array(rendition.bytes) });
          created.set(rendition.path, now().getTime());
        }
      }
      puts += 1;
    },
    async removeRejected(args) {
      const paths = await rejectedObjectPaths(args);
      return { removed: await bucket.removePaths(paths) };
    },
    async sweepOrphanVariants(args) {
      return runOrphanSweep(bucket, args, now());
    },
    async read(path: string) {
      const parsed = parseStockVariantPath(path);
      if (!parsed) throw new StorageError("invalid_request", "Only a stock variant path can be read.");
      const found = objects.get(path);
      return found ? { contentType: `image/${parsed.format}` as const, bytes: new Uint8Array(found.bytes) } : null;
    },
  };
}

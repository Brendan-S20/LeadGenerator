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
import { parseStockVariantPath } from "./paths";
import { renderStockRenditions, sameBytes } from "./reencode";
import type { StockBytesPut, StockBytesStore, StockRendition } from "./types";

export interface StoredObject {
  readonly contentType: StockRendition["contentType"];
  readonly bytes: Uint8Array;
}

export interface FakeStockBytesStore extends StockBytesStore {
  /** Every stored object by path (`stock-photos/<id>/<file>`), in write order. */
  readonly objects: ReadonlyMap<string, StoredObject>;
  /** A stored object's bytes, copied, or null. */
  get(path: string): Uint8Array | null;
  /** Puts that resolved. */
  readonly puts: number;
}

export interface FakeStockBytesOptions {
  /** When set, the page URL must start with it, as the live store requires Pexels'. */
  readonly pagePrefix?: string;
}

export function fakeStockBytesStore(options: FakeStockBytesOptions = {}): FakeStockBytesStore {
  const objects = new Map<string, StoredObject>();
  let puts = 0;

  return {
    objects,
    get puts() {
      return puts;
    },
    get(path) {
      const found = objects.get(path);
      return found ? new Uint8Array(found.bytes) : null;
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
        if (!objects.has(rendition.path)) {
          objects.set(rendition.path, { contentType: rendition.contentType, bytes: new Uint8Array(rendition.bytes) });
        }
      }
      puts += 1;
    },
    async read(path: string) {
      const parsed = parseStockVariantPath(path);
      if (!parsed) throw new StorageError("invalid_request", "Only a stock variant path can be read.");
      const found = objects.get(path);
      return found ? { contentType: `image/${parsed.format}` as const, bytes: new Uint8Array(found.bytes) } : null;
    },
  };
}

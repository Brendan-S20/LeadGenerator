import type { PackId } from "@/lib/industry/packs";
import type { StockSlotKind } from "@/lib/photos/stock";
import type { StockLibraryPhoto, StockPlacedMedia } from "@/lib/schemas/stock";
import type { StockLibraryPort } from "./stock";

/**
 * Test doubles for DRESS's stock placement. Not a test file.
 *
 * `libraryPhoto` builds an approved library row in the shape `listApproved`
 * returns; `memoryStockPort` answers `listApproved` from a list and mints a
 * tenant media row per place call the way the platform's store does (the
 * record copied, slot `stock:atmosphere`, idempotent per tenant and photo),
 * recording every call so a test can prove what was and was not asked.
 */

export function libraryId(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

export function libraryPhoto(
  n: number,
  over: Partial<StockLibraryPhoto> & { readonly pack: PackId; readonly subjectId: string; readonly altText: string },
): StockLibraryPhoto {
  const providerPhotoId = String(1_000_000 + n);
  return {
    id: libraryId(n),
    provider: "pexels",
    providerPhotoId,
    kind: "atmosphere",
    width: 3000,
    height: 2000,
    providerPageUrl: `https://www.pexels.com/photo/fixture-${providerPhotoId}/`,
    photographerName: `Fixture Photographer ${n}`,
    status: "approved",
    reviewedAt: "2026-09-25T12:00:00.000Z",
    reviewedBy: "Fixture Operator",
    ...over,
  };
}

export interface MemoryStockPort extends StockLibraryPort {
  readonly listCalls: { pack: PackId; kind: StockSlotKind }[];
  readonly placeCalls: { slug: string; stockPhotoId: string }[];
  readonly minted: Map<string, StockPlacedMedia>;
}

export function memoryStockPort(
  rows: readonly unknown[],
  options: { readonly mintAs?: (row: StockLibraryPhoto, media: StockPlacedMedia) => unknown; readonly failPlace?: boolean } = {},
): MemoryStockPort {
  const listCalls: MemoryStockPort["listCalls"] = [];
  const placeCalls: MemoryStockPort["placeCalls"] = [];
  const minted = new Map<string, StockPlacedMedia>();
  let next = 1;
  return {
    listCalls,
    placeCalls,
    minted,
    async listApproved(pack, kind) {
      listCalls.push({ pack, kind });
      return rows.map((r) => structuredClone(r));
    },
    async place(slug, stockPhotoId) {
      placeCalls.push({ slug, stockPhotoId });
      if (options.failPlace) throw new Error("place failed");
      const row = rows.find((r) => (r as StockLibraryPhoto).id === stockPhotoId) as StockLibraryPhoto | undefined;
      if (!row) throw new Error("no such library row");
      const key = `${slug}:${row.providerPhotoId}`;
      let media = minted.get(key);
      if (!media) {
        media = {
          id: `10000000-0000-4000-8000-${String(next++).padStart(12, "0")}`,
          license: "pexels",
          slot: "stock:atmosphere",
          stockPhotoId: row.id,
          storagePath: `stock-photos/${row.id}/source.jpg`,
          altText: row.altText,
          providerPhotoId: row.providerPhotoId,
          providerPageUrl: row.providerPageUrl,
          photographerName: row.photographerName,
          reviewStatus: "approved",
        };
        minted.set(key, media);
      }
      return { media: options.mintAs ? options.mintAs(row, media) : structuredClone(media) };
    },
  };
}

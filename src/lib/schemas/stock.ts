import { z } from "zod";
import { PACK_IDS } from "@/lib/industry/packs";
import { STOCK_SLOT_KINDS, STOCK_VARIANT_WIDTHS, type StockImage } from "@/lib/photos/stock";

/**
 * Zod contracts at the stock boundary. INV-29, ADR-0020 decisions 3 and 5.
 *
 * DRESS reads two things it does not own: approved rows from the stock
 * library, and the tenant `media` row the store's place call returns. Both
 * cross a boundary (the db provider, the platform's store), so both parse here
 * before a field of either reaches a page. A row that does not parse is not
 * placed: the position renders without stock, which is always a safe outcome.
 *
 * `StockImageRef` is the stored form of what the renderer draws, the
 * `StockImage` of `src/lib/photos/stock.ts` as a schema, so a stored page
 * version carrying stock is validated on the way back in exactly as it was on
 * the way out.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Pexels only (INV-29). `fake` rows exist in the platform's in-memory tables under test and are never placed. */
const PEXELS_PAGE = /^https:\/\/www\.pexels\.com\/[^\s"'<>]+$/;

/**
 * One approved library row, as DRESS reads it from `listApproved`. Only the
 * fields placement uses; the rest of the row is the store's.
 */
export const StockLibraryPhoto = z.object({
  id: z.string().regex(UUID),
  provider: z.literal("pexels"),
  providerPhotoId: z.string().min(1),
  pack: z.enum(PACK_IDS),
  subjectId: z.string().min(1),
  kind: z.enum(STOCK_SLOT_KINDS),
  altText: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  providerPageUrl: z.string().regex(PEXELS_PAGE),
  photographerName: z.string().trim().min(1),
  status: z.literal("approved"),
  reviewedAt: z.string().min(1),
  reviewedBy: z.string().min(1),
});
export type StockLibraryPhoto = z.infer<typeof StockLibraryPhoto>;

/**
 * The tenant `media` row the store's place call returns (migration 0011's
 * `media` with license `pexels`). Parsed so a row that is not a stock row,
 * not approved, or not stored under the library's bucket never renders.
 */
export const StockPlacedMedia = z.object({
  id: z.string().regex(/^[A-Za-z0-9-]{1,64}$/),
  license: z.literal("pexels"),
  slot: z.literal("stock:atmosphere"),
  stockPhotoId: z.string().regex(UUID),
  storagePath: z.string().regex(/^stock-photos\/[0-9a-f-]{36}\//),
  altText: z.string().min(1),
  providerPhotoId: z.string().min(1),
  providerPageUrl: z.string().regex(PEXELS_PAGE),
  photographerName: z.string().trim().min(1),
  reviewStatus: z.literal("approved"),
});
export type StockPlacedMedia = z.infer<typeof StockPlacedMedia>;

const variantSet = z.object(
  Object.fromEntries(STOCK_VARIANT_WIDTHS.map((w) => [String(w), z.string().min(1)])) as Record<
    `${(typeof STOCK_VARIANT_WIDTHS)[number]}`,
    z.ZodString
  >,
);

/** The stored form of a placed stock image (ADR-0020 decision 5). */
export const StockImageRef = z
  .object({
    source: z.literal("stock"),
    kind: z.enum(STOCK_SLOT_KINDS),
    mediaId: z.string().min(1),
    positionId: z.string().min(1),
    width: z.number().positive(),
    height: z.number().positive(),
    alt: z.string().min(1),
    variants: z.object({ avif: variantSet, webp: variantSet }),
    credit: z.object({ photographerName: z.string().min(1), pageUrl: z.string().regex(PEXELS_PAGE) }),
  })
  .strict();

/**
 * A stored ref, parsed, as the renderer's input. The return type is the
 * compiler's check that the schema and `StockImage` agree: if either drifts,
 * this stops typing.
 */
export function parseStockImageRef(value: unknown): StockImage {
  return StockImageRef.parse(value);
}

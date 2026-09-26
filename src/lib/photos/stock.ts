import type { SectionKind } from "@/lib/schemas/site";
import type { SlotKind } from "./slots";

/**
 * Stock photo positions. INV-29 placement bounds 1 to 4, docs/03; ADR-0020
 * decisions 1, 2 and 5.
 *
 * A stock photo is neither the customer's nor ours, and it may never stand in
 * for the business's own work, people, premises, vehicles or location. Every
 * `SlotKind` in `./slots.ts` asks for exactly those things, so stock gets its
 * own kind in its own type and never joins that union (ADR-0020 decision 1:
 * adding members to `SlotKind` would make every consumer of it, `slotsFor`,
 * `readiness`, the upload allowlist and `localPhoto`, filter stock out by
 * hand, and S5 would rest on each of them remembering to).
 *
 * The one live kind is `atmosphere`: a full-bleed photograph between two
 * sections with no text on it and no words of its own (the visible credit
 * line was retired 2026-09-26 by the INV-29 bound 6 amendment; the credit
 * lives in the variants' XMP and the export credits file).
 * `backdrop` (text over a photo) is named here and deferred: it needs a
 * contrast proof per theme over an image nobody has seen, and the sections
 * that carry text are the ones that carry claims.
 */

export const STOCK_SLOT_KINDS = ["atmosphere"] as const;
export type StockSlotKind = (typeof STOCK_SLOT_KINDS)[number];

/** Named in ADR-0020 and deferred. Not renderable; kept so nobody re-invents it under another name. */
export const DEFERRED_STOCK_SLOT_KINDS = ["backdrop"] as const;
export type DeferredStockSlotKind = (typeof DEFERRED_STOCK_SLOT_KINDS)[number];

/**
 * The slot prefix a stock media row carries (`media.slot = 'stock:atmosphere'`,
 * migration 0011's `media_stock_slot` CHECK). No owner slot id may begin with
 * it; `stock.test.ts` asserts that against every pack's owner slots.
 */
export const STOCK_SLOT_PREFIX = "stock:";
export type StockSlotId = `${typeof STOCK_SLOT_PREFIX}${StockSlotKind}`;

export function stockSlotId(kind: StockSlotKind): StockSlotId {
  return `${STOCK_SLOT_PREFIX}${kind}`;
}

/**
 * The only section kinds a stock band may sit between. INV-29 bound 4 as
 * structure: none of these is a review, a person, a licence, a town list, a
 * gallery or a statistic plate by kind. Content can still carry a claim, so
 * the render-time rule in `src/lib/design/stock-positions.ts` also skips a
 * position whose neighbour carries one. Widening this list is a compliance
 * review, not a design change (ADR-0020 decision 2).
 */
export const STOCK_SAFE_NEIGHBORS = ["services", "process", "faq", "cta"] as const satisfies readonly SectionKind[];
export type StockSafeNeighbor = (typeof STOCK_SAFE_NEIGHBORS)[number];

export function isStockSafeNeighbor(kind: SectionKind): kind is StockSafeNeighbor {
  return (STOCK_SAFE_NEIGHBORS as readonly string[]).includes(kind);
}

/** ADR-0020 decision 1: variants made once at library approval. */
export const STOCK_VARIANT_WIDTHS = [640, 1280, 1920] as const;
export type StockVariantWidth = (typeof STOCK_VARIANT_WIDTHS)[number];
export type StockVariantSet = Readonly<Record<StockVariantWidth, string>>;

/**
 * A stock photo placed in a stock position: what the renderer draws.
 *
 * Built by the pipeline's DRESS stage from the tenant's `media` row (ADR-0020
 * decisions 3 and 5), never by a model and never by the renderer. The
 * renderer does no lookup: the URLs are already paths on our own origin, the
 * credit is already copied from the row, and the alt is already the subject's
 * template text from `src/lib/industry/stock-subjects.ts`.
 *
 * `source: "stock"` is the discriminant that keeps this out of every owner
 * position: an owner position takes `OwnerImage`, and a `StockImage` does not
 * type as one (bound 1 is a type error before it is a test).
 */
export interface StockImage {
  readonly source: "stock";
  readonly kind: StockSlotKind;
  /** The tenant's own `media` row, never the library row (ADR-0020 decision 5). */
  readonly mediaId: string;
  /** A `StockPosition.id` from `src/lib/design/stock-positions.ts`. */
  readonly positionId: string;
  /** Intrinsic size of the largest variant, for the width and height attributes. */
  readonly width: number;
  readonly height: number;
  /** The subject's alt template, verbatim. Never model-written (INV-29 bound 4). */
  readonly alt: string;
  /** Root-relative paths on our own origin. A third-party host is never drawn (S2). */
  readonly variants: { readonly avif: StockVariantSet; readonly webp: StockVariantSet };
  /** INV-29 bound 6, rendered as "Photo by {photographerName} on Pexels". */
  readonly credit: { readonly photographerName: string; readonly pageUrl: string };
}

/**
 * An owner photo in an owner slot. The shape ADR-0019 slice A fills in; the
 * discriminant is what matters here, and it is fixed.
 */
export interface OwnerImage {
  readonly source: "owner";
  readonly slotKind: SlotKind;
  readonly slotId: string;
  readonly mediaId: string;
  readonly alt: string;
}

export type PlacedImage = OwnerImage | StockImage;

/** What an owner position accepts. Stock is not in it, by construction. */
export type OwnerPlacement = Extract<PlacedImage, { source: "owner" }>;

/** The credit line, one template (ADR-0020 decision 5). */
export function stockCreditText(credit: StockImage["credit"]): string {
  return `Photo by ${credit.photographerName} on Pexels`;
}

const PEXELS_PAGE = /^https:\/\/www\.pexels\.com\/[^\s"'<>]+$/;

/**
 * Why a placed stock image may not be drawn, or null when it may.
 *
 * The loud check for a third-party image host is the QA gate's (S2, wave 2b).
 * This is the renderer refusing to draw what it cannot draw honestly: a URL
 * off our origin, a credit that does not point at the photo's Pexels page, or
 * an empty name or alt. A refused image renders nothing, exactly like a
 * skipped position.
 */
export function stockImageProblem(image: StockImage): string | null {
  for (const format of ["avif", "webp"] as const) {
    for (const w of STOCK_VARIANT_WIDTHS) {
      const url = image.variants[format][w];
      if (typeof url !== "string" || !url.startsWith("/") || url.startsWith("//") || /[\s"'<>\\]/.test(url)) {
        return `${format} ${w} variant is not a root-relative path on our origin`;
      }
    }
  }
  if (!PEXELS_PAGE.test(image.credit.pageUrl)) return "credit does not link a www.pexels.com page";
  if (image.credit.photographerName.trim().length === 0) return "credit has no photographer name";
  if (image.alt.trim().length === 0) return "alt is empty";
  if (!(image.width > 0 && image.height > 0)) return "intrinsic size is missing";
  return null;
}

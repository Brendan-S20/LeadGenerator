import type { SlotKind } from "./slots";

/**
 * Owner photos as render input. ADR-0019 decisions 5, 6 and 7; the slice B
 * contract in `.claude/hive/STATE.md` (sprint 2026-09-25-s).
 *
 * The owner's own photograph in an owner slot: their crew, their jobs, their
 * premises. It arrives here already approved, already resized and already on
 * our origin. The renderer does no lookup and makes no choice: the promote
 * builds this from an approved `media` row, and the renderer draws it where the
 * fixed per-pack map in `src/lib/design/owner-positions.ts` says, or draws
 * today's plate.
 *
 * Parallel to `StockImage` in `./stock.ts`, with two differences that matter.
 * There is no credit: an owner photo is the owner's, so it carries no credit
 * line and no third-party link (the stock band's credit is stock-only, INV-29
 * bound 6). And the variant set can be short: variants are made at approval,
 * never wider than the master (`ownerVariantWidths` in
 * `src/lib/providers/storage/paths.ts`), so a 1600 px master has no 1920. The
 * 640 is always there, because the upload floor is a 720 px short edge.
 *
 * The alt is the media row's `alt_text` verbatim: a per-slot template plus the
 * display name (`src/app/_lib/photos/alt.ts`), confirmed by the review that
 * approved the photo. Never a model describing the photo (INV-9, ADR-0019
 * decision 5).
 */

/** ADR-0019 decision 7: 640, 1280 and 1920 wide, AVIF and WebP, made at approval. */
export const OWNER_VARIANT_WIDTHS = [640, 1280, 1920] as const;
export type OwnerVariantWidth = (typeof OWNER_VARIANT_WIDTHS)[number];
export const OWNER_VARIANT_FORMATS = ["avif", "webp"] as const;
export type OwnerVariantFormat = (typeof OWNER_VARIANT_FORMATS)[number];

/** Root-relative variant paths by width. Short when the master is narrower than 1920. */
export type OwnerVariantSet = Readonly<Partial<Record<OwnerVariantWidth, string>>>;

export interface OwnerPhotoRender {
  /** The tenant's own `media` row id. Every variant path names it. */
  readonly mediaId: string;
  /** The owner slot kind the photo was asked for. Must equal its key in `OwnerPhotoMap`. */
  readonly slot: SlotKind;
  /** `/_media/<mediaId>/<width>.<format>`, both formats, the same widths in each. */
  readonly variants: { readonly avif: OwnerVariantSet; readonly webp: OwnerVariantSet };
  /** Intrinsic size of the master, for the width and height attributes and the aspect. */
  readonly width: number;
  readonly height: number;
  /** The media row's alt text, verbatim. Operator or template, never a model. */
  readonly alt: string;
}

/**
 * What `RenderInput.ownerPhotos` carries: at most one approved photo per owner
 * slot kind. Omitted, or empty, every slot draws its plate and the page is byte
 * for byte what it was before owner photos existed.
 */
export type OwnerPhotoMap = Readonly<Partial<Record<SlotKind, OwnerPhotoRender>>>;

/** The served path of one owner variant: the same shape as stock, `/_media/<media id>/<W>.<fmt>`. */
export function ownerMediaPath(mediaId: string, width: OwnerVariantWidth, format: OwnerVariantFormat): string {
  return `/_media/${mediaId}/${width}.${format}`;
}

/** The widths present in a set, ascending. */
export function ownerVariantWidthsIn(set: OwnerVariantSet): OwnerVariantWidth[] {
  return OWNER_VARIANT_WIDTHS.filter((w) => typeof set[w] === "string");
}

/** A media id as it may appear in a path segment: a uuid or a plain slug-safe id, nothing else. */
const MEDIA_ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;

/**
 * Why an owner photo may not be drawn, or null when it may. The
 * `stockImageProblem` counterpart.
 *
 * The renderer refusing what it cannot draw honestly: a path that is not a
 * root-relative `/_media` path for this very media row, a width or format
 * that disagrees with its key, a format missing a width the other has, no 640,
 * an empty alt, or no intrinsic size. A refused photo renders the plate,
 * exactly as if it had never arrived. The loud check for an off-origin image
 * is the QA gate's (S2); this one is quiet on purpose, because the plate is
 * always a safe answer and a half-drawn photo never is.
 *
 * `slot`, when given, is the key the photo arrived under; a photo keyed under
 * a kind it was not asked for is refused, so a crew photo can never be drawn
 * as a before shot because a map was built wrong.
 *
 * Slice A's alt module exposes no model-tell or claim check; the alt is a
 * template filled with the display name. When it grows one, it is called here.
 */
export function ownerPhotoProblem(photo: OwnerPhotoRender, slot?: SlotKind): string | null {
  if (slot !== undefined && photo.slot !== slot) return `keyed as ${slot} but asked for as ${photo.slot}`;
  if (typeof photo.mediaId !== "string" || !MEDIA_ID.test(photo.mediaId)) return "media id is not path safe";
  const avif = ownerVariantWidthsIn(photo.variants.avif);
  const webp = ownerVariantWidthsIn(photo.variants.webp);
  if (avif.join() !== webp.join()) return "the avif and webp sets carry different widths";
  if (!webp.includes(640)) return "the 640 variant is missing";
  for (const format of OWNER_VARIANT_FORMATS) {
    const set = photo.variants[format];
    for (const key of Object.keys(set)) {
      if (!(OWNER_VARIANT_WIDTHS as readonly number[]).includes(Number(key))) return `${format} carries an unknown width ${key}`;
    }
    for (const w of ownerVariantWidthsIn(set)) {
      if (set[w] !== ownerMediaPath(photo.mediaId, w, format)) {
        return `${format} ${w} variant is not /_media/<media id>/${w}.${format} on our origin`;
      }
    }
  }
  if (typeof photo.alt !== "string" || photo.alt.trim().length === 0) return "alt is empty";
  if (!(Number.isFinite(photo.width) && Number.isFinite(photo.height) && photo.width > 0 && photo.height > 0)) {
    return "intrinsic size is missing";
  }
  return null;
}

import { ownerPhotoProblem, type OwnerPhotoRender } from "@/lib/photos/owner";
import { pairFloorProblem } from "@/lib/design/owner-positions";
import { ownerPicture } from "./html";

/**
 * Issue #66: the Growth and Command before and after gallery, more than one
 * pair, in the order the owner set, each with the owner's caption.
 *
 * Drawn into a stored page as it is served (`src/app/_lib/owner-gallery/
 * serve.ts`), never stored, so a pair the owner takes off is off on the next
 * request. It takes the place of the gallery band's body: today's waiting
 * frame goes, and a pair the operator's promote already placed stays first,
 * as it was drawn (the caller passes it as `lead`). The confirmed jobs list,
 * when the page has one, stays under the pairs, less any card whose caption a
 * pair already shows.
 *
 * No design decision is made here that a theme has not already made
 * (ADR-0007): each pair is the plate the gallery band already draws, the
 * theme's own `.pair`, `.shot` and `.shot-tag` rules, at 4/3, split down the
 * middle. The only rules added are the grid that lays the pairs out, the
 * photo fill the renderer's own owner photo rules use, and the caption, in
 * the theme's ink and heading weight. No colour is added.
 *
 * The caption is the owner's, checked before it gets here
 * (`src/lib/pipeline/gallery-caption.ts`), and it is also each half's alt
 * text, "Before: <caption>" and "After: <caption>", so a screen reader hears
 * the same words a sighted visitor reads, and nothing describes a photo that
 * the owner did not write (INV-9, ADR-0019 decision 5).
 */

export interface OwnerGalleryRenderPair {
  readonly before: OwnerPhotoRender;
  readonly after: OwnerPhotoRender;
  readonly caption: string;
}

const ESC: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!);

/** One pair across, two from a tablet up: each half is a quarter of the row there, and 275 px at the widest wrap. */
const SIZES = "(min-width:1140px) 275px, (min-width:760px) 25vw, 50vw";

export const OWNER_GALLERY_CSS = `
.owner-gallery .og-pairs{display:grid;gap:var(--gap)}
.owner-gallery .og-pair{margin:0}
.owner-gallery .shot.photo{padding:11px}
.owner-gallery .shot.photo picture{position:absolute;inset:0;display:block;width:100%;height:100%}
.owner-gallery .shot.photo img{display:block;width:100%;height:100%;object-fit:cover;object-position:50% 50%}
.owner-gallery .shot.photo::before,.owner-gallery .shot.photo::after{display:none}
.owner-gallery .shot.after.photo{border-left:1px solid var(--line)}
.owner-gallery .og-caption{margin:10px 0 0;color:var(--ink);font-weight:700;font-size:var(--f-body, 17px);line-height:1.35}
.band.invert .owner-gallery .og-caption{color:var(--surface)}
@media (min-width:760px){.owner-gallery .og-pairs{grid-template-columns:repeat(2,minmax(0,1fr))}}
`;

/** Why a pair may not be drawn, or null when it may: the renderer's own photo check on each half, and the pair floor. */
export function galleryPairProblem(pair: OwnerGalleryRenderPair): string | null {
  if (pair.caption.trim().length === 0) return "caption is empty";
  return ownerPhotoProblem(pair.before, "job_before") ?? ownerPhotoProblem(pair.after, "job_after") ?? pairFloorProblem(pair.before, pair.after);
}

function withAlt(photo: OwnerPhotoRender, alt: string): OwnerPhotoRender {
  return { ...photo, alt };
}

/**
 * The gallery body for the pairs that pass `galleryPairProblem`, in the order
 * given, after `lead` (the stored page's own placed pair, kept as it was drawn,
 * or nothing) and followed by `tail` (the band's confirmed jobs list, or
 * nothing). Empty string when no pair passes, so the caller leaves the page
 * as it was.
 */
export function ownerGalleryHtml(pairs: readonly OwnerGalleryRenderPair[], tail = "", lead = ""): string {
  const drawable = pairs.filter((p) => galleryPairProblem(p) === null);
  if (drawable.length === 0) return "";
  const figures = drawable
    .map((p) => {
      const caption = p.caption.trim();
      return `<figure class="job filled og-pair">
      <div class="pair">
        <div class="shot before photo">${ownerPicture(withAlt(p.before, `Before: ${caption}`), SIZES, false)}<span class="shot-tag">Before</span></div>
        <div class="shot after photo">${ownerPicture(withAlt(p.after, `After: ${caption}`), SIZES, false)}<span class="shot-tag">After</span></div>
      </div>
      <figcaption class="og-caption">${esc(caption)}</figcaption>
    </figure>`;
    })
    .join("");
  return `<div class="gallery owner-gallery"><div class="og-pairs">${lead}${figures}</div>${tail}</div>`;
}

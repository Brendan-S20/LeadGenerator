import type { PackId } from "@/lib/industry/packs";
import type { SectionKind } from "@/lib/schemas/site";
import type { SlotKind } from "@/lib/photos/slots";
import { ownerPhotoProblem, type OwnerPhotoMap, type OwnerPhotoRender } from "@/lib/photos/owner";

/**
 * Where an owner photo renders, per pack. ADR-0019 decision 7; ADR-0007;
 * docs/05-design-system.md section 7.
 *
 * Slot to position is fixed design data. The model never sees a photo and
 * never picks a position; the renderer reads this map and nothing else.
 *
 * Four positions, each an existing object on the page, so a filled slot drops
 * a photograph into a box that was already drawn and the page around it does
 * not move:
 *
 *   hero     the hero panel, on a page whose hero section carries an image
 *            slot. The kinds are the pack's own hero ask first: the empty
 *            panel names the first of hero, crew, interior or exterior the
 *            pack asks for, so the photo that fills it is the one it asked for.
 *   gallery  the first before and after frame. Both halves or neither: half a
 *            pair is not proof (`readiness`), so it never renders.
 *   team     one wide photo over the people grid in a team or bios band.
 *   place    one photo beside the address in a contact, showroom or office
 *            band: the door, or the room, a customer is about to walk into.
 *
 * One photo renders once per page. The hero takes first; a kind the hero
 * used is skipped further down the same page, so the crew photo is not the
 * hero and the team photo two screens apart. On a page without a hero panel
 * (about, contact) the same photo is free for its own band.
 *
 * `person` and `product` have no position yet. A person photo belongs beside
 * a named person, and the owner slot asks for "a photo of you" without saying
 * which name in the people list that is; drawing it beside a name would be the
 * renderer asserting an identity (INV-9). Recorded as a follow-up, not guessed.
 */

export type OwnerPositionId = "hero" | "gallery" | "team" | "place";

export interface OwnerPositions {
  /** Kinds the hero panel takes, first present wins. */
  readonly hero: readonly SlotKind[];
  /** Section kinds whose band draws the team photo, and the kinds it takes. */
  readonly team: { readonly in: readonly SectionKind[]; readonly kinds: readonly SlotKind[] };
  /** Section kinds whose band draws the place photo, and the kinds it takes. */
  readonly place: { readonly in: readonly SectionKind[]; readonly kinds: readonly SlotKind[] };
}

const TEAM_BANDS: readonly SectionKind[] = ["team", "bios"];
const PLACE_BANDS: readonly SectionKind[] = ["contact", "showroom", "office"];

export const OWNER_POSITIONS: Record<PackId, OwnerPositions> = {
  /* The hero asks for the crew on a job; no pack slot asks for a hero shot. */
  trades_replacement: {
    hero: ["hero", "crew"],
    team: { in: TEAM_BANDS, kinds: ["crew"] },
    place: { in: PLACE_BANDS, kinds: ["exterior", "interior"] },
  },
  /* The truck with the name on it is this pack's hero. */
  trades_emergency: {
    hero: ["hero", "crew"],
    team: { in: TEAM_BANDS, kinds: ["crew"] },
    place: { in: PLACE_BANDS, kinds: ["exterior", "interior"] },
  },
  /* Clean bays read as competence; the front of the shop finds the door. */
  auto_marine: {
    hero: ["hero", "interior", "exterior"],
    team: { in: TEAM_BANDS, kinds: ["crew"] },
    place: { in: PLACE_BANDS, kinds: ["exterior", "interior"] },
  },
  /* The showroom is most of the pitch, so it leads; the outside finds the lot. */
  showroom_retail: {
    hero: ["hero", "interior", "exterior"],
    team: { in: TEAM_BANDS, kinds: ["crew"] },
    place: { in: PLACE_BANDS, kinds: ["exterior", "interior"] },
  },
  /* The room a client sits in; the entrance for somebody nervous. */
  professional_b2b: {
    hero: ["hero", "interior", "exterior"],
    team: { in: TEAM_BANDS, kinds: ["crew"] },
    place: { in: PLACE_BANDS, kinds: ["exterior", "interior"] },
  },
  /* The team is who the patient meets; reception is the comfort decision. */
  medical_dental: {
    hero: ["hero", "crew", "interior"],
    team: { in: TEAM_BANDS, kinds: ["crew"] },
    place: { in: PLACE_BANDS, kinds: ["interior", "exterior"] },
  },
};

/** The one approved, drawable photo for a kind, or undefined. Checks the key and the paths. */
export function drawableOwnerPhoto(photos: OwnerPhotoMap | undefined, kind: SlotKind): OwnerPhotoRender | undefined {
  const photo = photos?.[kind];
  if (!photo || ownerPhotoProblem(photo, kind)) return undefined;
  return photo;
}

/**
 * Per page, which photos render where. Built once per page, consumed by the
 * renderer's slot functions in document order, so "once per page" is a fact
 * of the traversal rather than something each slot remembers.
 */
export class OwnerPhotoPage {
  private readonly used = new Set<SlotKind>();
  /** True once anything rendered, so the photo rules are emitted only on a page that draws one. */
  drew = false;

  constructor(
    private readonly positions: OwnerPositions,
    private readonly photos: OwnerPhotoMap | undefined,
  ) {}

  private take(kinds: readonly SlotKind[]): OwnerPhotoRender | undefined {
    for (const kind of kinds) {
      if (this.used.has(kind)) continue;
      const photo = drawableOwnerPhoto(this.photos, kind);
      if (!photo) continue;
      this.used.add(kind);
      this.drew = true;
      return photo;
    }
    return undefined;
  }

  hero(): OwnerPhotoRender | undefined {
    return this.take(this.positions.hero);
  }

  /** Both halves, or nothing. */
  pair(): { before: OwnerPhotoRender; after: OwnerPhotoRender } | undefined {
    if (this.used.has("job_before") || this.used.has("job_after")) return undefined;
    const before = drawableOwnerPhoto(this.photos, "job_before");
    const after = drawableOwnerPhoto(this.photos, "job_after");
    if (!before || !after) return undefined;
    this.used.add("job_before");
    this.used.add("job_after");
    this.drew = true;
    return { before, after };
  }

  team(section: SectionKind): OwnerPhotoRender | undefined {
    if (!this.positions.team.in.includes(section)) return undefined;
    return this.take(this.positions.team.kinds);
  }

  place(section: SectionKind): OwnerPhotoRender | undefined {
    if (!this.positions.place.in.includes(section)) return undefined;
    return this.take(this.positions.place.kinds);
  }
}

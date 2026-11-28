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
 * Each position also has a size floor, ADR-0019 decision 7, checked on the
 * master's intrinsic size (`OwnerPhotoRender.width` and `height`). A photo
 * under its position's floor is treated exactly like a refused photo: the
 * position moves on to its next kind, or draws the plate, and the kind stays
 * free for a later position on the page whose floor it does meet. The upload
 * already guarantees a 720 px short edge (ADR-0019 decision 3), so the team
 * and place positions add nothing to it.
 *
 * `person` and `product` have no position yet. A person photo belongs beside
 * a named person, and the owner slot asks for "a photo of you" without saying
 * which name in the people list that is; drawing it beside a name would be the
 * renderer asserting an identity (INV-9). Recorded as a follow-up, not guessed.
 */

export type OwnerPositionId = "hero" | "gallery" | "team" | "place";

/**
 * ADR-0019 decision 7's floors, on the master's intrinsic size.
 *
 *   hero    long edge at least 1600 px, width over height 1.2 to 2.0
 *           inclusive. Every hero box is landscape (3:2 to 5:2), so a
 *           portrait or a panorama would keep a strip of itself.
 *   pair    each half long edge at least 1000 px, and both halves in the
 *           same orientation, or the before and after stop matching when
 *           both are cropped into the same 4:3 box.
 *   people  short edge at least 720 px, portrait or square. No position
 *           draws a person yet (INV-9, above); this is the floor the first
 *           one takes. It is not the team band's: that box is 3:2 or 2:1,
 *           and a crew photo is a wide shot of people working.
 */
export const OWNER_FLOORS = {
  hero: { minLongEdge: 1600, minAspect: 1.2, maxAspect: 2.0 },
  pair: { minLongEdge: 1000 },
  people: { minShortEdge: 720 },
} as const;

type Size = Pick<OwnerPhotoRender, "width" | "height">;

export type Orientation = "landscape" | "portrait" | "square";

export function orientationOf({ width, height }: Size): Orientation {
  return width > height ? "landscape" : width < height ? "portrait" : "square";
}

/** Why a photo may not fill the hero panel, or null when it may. */
export function heroFloorProblem({ width, height }: Size): string | null {
  const f = OWNER_FLOORS.hero;
  if (Math.max(width, height) < f.minLongEdge) return `long edge under ${f.minLongEdge} px`;
  const aspect = width / height;
  if (aspect < f.minAspect || aspect > f.maxAspect) return `aspect ${aspect.toFixed(2)} is outside ${f.minAspect} to ${f.maxAspect}`;
  return null;
}

/** Why a before and after may not render as a pair, or null when they may. Both halves or neither. */
export function pairFloorProblem(before: Size, after: Size): string | null {
  const f = OWNER_FLOORS.pair;
  for (const [name, half] of [["before", before], ["after", after]] as const) {
    if (Math.max(half.width, half.height) < f.minLongEdge) return `${name} long edge under ${f.minLongEdge} px`;
  }
  if (orientationOf(before) !== orientationOf(after)) return "the halves are not in the same orientation";
  return null;
}

/** Why a photo may not be drawn as a person, or null when it may. For the first person position. */
export function peopleFloorProblem(photo: Size): string | null {
  if (Math.min(photo.width, photo.height) < OWNER_FLOORS.people.minShortEdge) return `short edge under ${OWNER_FLOORS.people.minShortEdge} px`;
  if (orientationOf(photo) === "landscape") return "landscape, where a person needs portrait or square";
  return null;
}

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
  /* Issue #176: the press or the counter leads; product photos belong to the
     catalog band, where each is named by its own product. */
  apparel_print: {
    hero: ["hero", "interior", "exterior"],
    team: { in: TEAM_BANDS, kinds: ["crew"] },
    place: { in: PLACE_BANDS, kinds: ["exterior", "interior"] },
  },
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

/** Both halves of the one owner pair when both are drawable and clear the pair floor, else undefined. Reads only. */
export function drawableOwnerPair(photos: OwnerPhotoMap | undefined): { before: OwnerPhotoRender; after: OwnerPhotoRender } | undefined {
  const before = drawableOwnerPhoto(photos, "job_before");
  const after = drawableOwnerPhoto(photos, "job_after");
  if (!before || !after || pairFloorProblem(before, after)) return undefined;
  return { before, after };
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

  private take(kinds: readonly SlotKind[], floor?: (photo: OwnerPhotoRender) => string | null): OwnerPhotoRender | undefined {
    for (const kind of kinds) {
      if (this.used.has(kind)) continue;
      const photo = drawableOwnerPhoto(this.photos, kind);
      if (!photo || floor?.(photo)) continue;
      this.used.add(kind);
      this.drew = true;
      return photo;
    }
    return undefined;
  }

  hero(): OwnerPhotoRender | undefined {
    return this.take(this.positions.hero, heroFloorProblem);
  }

  /** Both halves, or nothing: a half refused, or under the pair floor, refuses the pair. */
  pair(): { before: OwnerPhotoRender; after: OwnerPhotoRender } | undefined {
    if (this.used.has("job_before") || this.used.has("job_after")) return undefined;
    const drawable = drawableOwnerPair(this.photos);
    if (!drawable) return undefined;
    const { before, after } = drawable;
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

  /**
   * Issue #196: a direction theme's own position (`src/lib/render/directions.ts`),
   * the work photo beside a services or process list and the town photo
   * beside the service area. The theme names the bands and the kinds; this
   * only applies the once-per-page rule, so a crew photo the hero took is
   * not drawn again two screens down.
   */
  feature(kinds: readonly SlotKind[]): OwnerPhotoRender | undefined {
    return this.take(kinds);
  }
}

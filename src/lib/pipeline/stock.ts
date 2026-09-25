import type { PackId } from "@/lib/industry/packs";
import { UNIVERSAL_BARRED_TERMS, stockSubject } from "@/lib/industry/stock-subjects";
import { hash32 } from "@/lib/design/derive";
import { STOCK_MAX_PAGES, STOCK_POSITIONS, resolveStockBand, type StockPosition } from "@/lib/design/stock-positions";
import {
  STOCK_SLOT_PREFIX,
  STOCK_VARIANT_WIDTHS,
  stockImageProblem,
  type PlacedImage,
  type StockImage,
  type StockSlotKind,
  type StockVariantSet,
} from "@/lib/photos/stock";
import type { SlotKind } from "@/lib/photos/slots";
import type { BusinessFacts, SitePage } from "@/lib/schemas/site";
import { StockLibraryPhoto, StockPlacedMedia } from "@/lib/schemas/stock";

/**
 * DRESS, the stock placement step. INV-29 bounds 1 to 8 and the bound 7
 * ruling of 2026-09-25 (the T1 tenant filter); ADR-0020 decisions 2, 3 and 5;
 * ADR-0010's rendezvous discipline; ADR-0007.
 *
 * For each position in the designer's fixed per-pack map, this picks one
 * approved library photo for the pack and kind, by rendezvous hash over the
 * tenant's identity, the position id and the library row id. No model sees a
 * photo, a query or a position, and nothing here reads anything a model wrote
 * except to refuse: the pages are consulted only through the designer's skip
 * rule, so a position that would render nothing is never minted.
 *
 * Order, per position:
 *   1. Candidates: approved rows for the pack and kind that parse, whose
 *      subject is still on the allowlist for the kind, whose alt is still the
 *      subject's template verbatim, whose alt passes `stockAltProblem` for
 *      this tenant, whose subject clears T1 for this tenant, and which is not
 *      already placed elsewhere on this site.
 *   2. Pick: the highest `hash32(seed:positionId:rowId)`, ties on the row id.
 *      T1 runs in step 1, so it is final before the pick: a photo T1 refuses
 *      can never be picked, and when every candidate is refused the position
 *      renders without stock.
 *   3. Resolve: the pick is drawn provisionally through `resolveStockBand`. A
 *      position the skip rule refuses (a neighbour cut, unsafe, or carrying a
 *      claim) is not minted, so no tenant `media` row exists for a photo the
 *      site does not show.
 *   4. Mint: the store's place call writes the tenant's `media` row, copying
 *      the library record whole. The returned row is parsed and must agree
 *      with the pick on photo, alt and credit.
 *   5. Map: the row becomes the renderer's `StockImage`: variant paths on our
 *      own origin under the tenant media id, never the library id (ADR-0020
 *      decision 5), the credit from the row, the alt from the row.
 *
 * Every refusal is a skip with a reason, never an exception: a site without a
 * stock photo is always a correct site. An empty library, which is
 * production's state until 0011 is applied and photos are approved, makes no
 * place call at all, and with no port wired this step is not reached.
 */

/* -------------------------------------------------------------------------- */
/* The port                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * What DRESS needs from the stock store. The platform wires it from its own
 * modules, so this file imports nothing from `src/app`:
 *
 *   listApproved: (pack, kind) => tables.stockPhotos.listApproved(pack, kind)
 *   place:        (slug, id)   => placeStockPhoto(slug, id, { tables })
 *
 * Both return values are parsed here (`StockLibraryPhoto`, `StockPlacedMedia`)
 * before any field of them reaches a page.
 */
export interface StockLibraryPort {
  listApproved(pack: PackId, kind: StockSlotKind): Promise<readonly unknown[]>;
  place(slug: string, stockPhotoId: string): Promise<{ readonly media: unknown }>;
}

/**
 * The subject lookup placement reads. Structural, because the frame nouns
 * T1 needs are being added to `StockSubject` in parallel (industry-analyst,
 * wave 2b): until a subject declares them, T1 refuses it.
 */
export interface PlacementSubject {
  readonly id: string;
  readonly alt: string;
  readonly eligibleKinds: readonly string[];
  readonly frameNouns?: readonly string[];
}

export type SubjectLookup = (pack: PackId, subjectId: string) => PlacementSubject | undefined;

const defaultSubjectLookup: SubjectLookup = (pack, subjectId) => stockSubject(pack, subjectId);

export interface StockPlacementInput {
  readonly pack: PackId;
  readonly pages: readonly SitePage[];
  readonly facts: BusinessFacts;
  /** The store key the place call writes under. */
  readonly slug: string;
  /** The tenant's stable identity, ADR-0010's seed. Defaults to the slug upstream. */
  readonly seed: string;
}

export interface StockSkip {
  readonly positionId: string;
  readonly reason: string;
}

export interface StockPlacement {
  /** What the renderer draws, one per resolved position. */
  readonly images: StockImage[];
  /** The tenant media rows minted, in the same order, for the credit integrity check. */
  readonly media: StockPlacedMedia[];
  readonly skipped: StockSkip[];
}

const NONE: StockPlacement = Object.freeze({ images: [], media: [], skipped: [] }) as StockPlacement;

/* -------------------------------------------------------------------------- */
/* Word matching                                                              */
/* -------------------------------------------------------------------------- */

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The phrase as a whole-word, case-insensitive pattern; inner spaces match any run of spaces or hyphens. */
function wholeWord(phrase: string): RegExp | null {
  const words = phrase.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  const body = words.map(escapeRegex).join("[\\s-]+");
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, "iu");
}

/**
 * A service name's words for T1: split on anything that is not a letter
 * ("Board-Up" is board and up, "24/7 Drains" is drains), lowercased. No
 * stemming: the allowlist lists plurals and compounds literally ("hardwood"
 * and "skylight" are their own entries, and their absence from a subject is
 * deliberate), so a match is an exact word. Queen's ruling on the analyst's
 * note, 2026-09-25.
 */
export function serviceWords(name: string): Set<string> {
  return new Set(
    name
      .toLowerCase()
      .split(/[^\p{L}]+/u)
      .filter((w) => w.length > 0),
  );
}

/* -------------------------------------------------------------------------- */
/* T1                                                                         */
/* -------------------------------------------------------------------------- */

/** The subject's frame nouns, or null when it declares none (T1 then refuses it). */
export function frameNounsOf(subject: PlacementSubject): readonly string[] | null {
  const nouns = subject.frameNouns;
  if (!Array.isArray(nouns)) return null;
  const clean = nouns.filter((n): n is string => typeof n === "string" && n.trim().length > 0);
  return clean.length > 0 ? clean : null;
}

/**
 * INV-29 bound 7, ruling 2026-09-25, T1. Why this subject may not be placed
 * for this tenant, or null when it may.
 *
 * The one clause of bound 3 that is relative to the tenant is "a finished
 * result of the trade the site sells". The pack attestation covers only the
 * pack's example trades, so this is the mechanical cover for every other
 * trade: a subject whose frame names something the tenant sells is skipped.
 * Confirmed service names only, from `business_facts` (ADR-0003). A subject
 * that declares no frame nouns is refused: an unknown frame is not a clear one.
 */
export function t1Conflict(subject: PlacementSubject, facts: BusinessFacts): string | null {
  const nouns = frameNounsOf(subject);
  if (!nouns) return `subject ${subject.id} declares no frame nouns, so T1 cannot clear it`;
  const frame = new Set(nouns.map((n) => n.trim().toLowerCase()));
  for (const service of facts.services) {
    for (const word of serviceWords(service.name)) {
      if (frame.has(word)) {
        return `T1: the confirmed service "${service.name}" names "${word}", which is in the frame of subject ${subject.id}`;
      }
    }
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* Alt                                                                        */
/* -------------------------------------------------------------------------- */

const US_STATES = [
  "Alabama", "Alaska", "Arizona", "Arkansas", "California", "Colorado", "Connecticut", "Delaware", "Florida",
  "Georgia", "Hawaii", "Idaho", "Illinois", "Indiana", "Iowa", "Kansas", "Kentucky", "Louisiana", "Maine",
  "Maryland", "Massachusetts", "Michigan", "Minnesota", "Mississippi", "Missouri", "Montana", "Nebraska",
  "Nevada", "New Hampshire", "New Jersey", "New Mexico", "New York", "North Carolina", "North Dakota", "Ohio",
  "Oklahoma", "Oregon", "Pennsylvania", "Rhode Island", "South Carolina", "South Dakota", "Tennessee", "Texas",
  "Utah", "Vermont", "Virginia", "Washington", "West Virginia", "Wisconsin", "Wyoming", "America", "USA",
];

const FIRST_PERSON = ["we", "our", "ours", "us", "i", "my"];

const CORPORATE = new Set(["llc", "inc", "co", "corp", "ltd", "the", "and", "company", "pllc", "pc"]);

/** The business's own names and their distinctive words (four letters or more). */
function businessNames(facts: BusinessFacts): string[] {
  const names = [facts.displayName, facts.legalName].map((n) => n.trim()).filter(Boolean);
  const words = names
    .flatMap((n) => n.split(/[^\p{L}\p{N}']+/u))
    .filter((w) => w.length >= 4 && !CORPORATE.has(w.toLowerCase()));
  return [...new Set([...names, ...words])];
}

/** Every place the confirmed record names, plus the states. */
function placeNames(facts: BusinessFacts): string[] {
  return [
    facts.city,
    facts.region,
    facts.street,
    facts.postalCode,
    ...facts.serviceArea,
    ...US_STATES,
  ].filter((v): v is string => typeof v === "string" && v.trim().length > 0);
}

/**
 * INV-29 bound 4: why this alt may not render for this tenant, or null.
 *
 * Stock alt comes from the subject's template and describes only what is in
 * frame. It never contains the business name, "we", "our", a place name or a
 * claim. The template is fixed and tenant-blind, so this is the check that it
 * stays that way whatever the tenant is called and wherever it works: a
 * business named for the sky it is photographed under loses the photograph.
 * Claims are any digit and any of the allowlist's universal barred terms.
 */
export function stockAltProblem(alt: string, facts: BusinessFacts): string | null {
  if (alt.trim().length === 0) return "alt is empty";
  for (const name of businessNames(facts)) {
    if (wholeWord(name)?.test(alt)) return `alt names the business ("${name}")`;
  }
  for (const word of FIRST_PERSON) {
    if (wholeWord(word)?.test(alt)) return `alt speaks in the first person ("${word}")`;
  }
  for (const place of placeNames(facts)) {
    if (wholeWord(place)?.test(alt)) return `alt names a place ("${place}")`;
  }
  if (/\p{N}/u.test(alt)) return "alt carries a number, which reads as a claim";
  for (const term of UNIVERSAL_BARRED_TERMS) {
    if (wholeWord(term)?.test(alt)) return `alt carries a barred term ("${term}")`;
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* Paths                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * ADR-0019's reserved tenant-host media path. Stock bytes serve from it by
 * the tenant's `media` id, never the library id (ADR-0020 decision 5), so a
 * served URL names a row that carries this tenant's full INV-29 record.
 */
export const MEDIA_ROUTE = "/_media";

export type StockVariantFormat = "avif" | "webp";

export function stockVariantPath(mediaId: string, format: StockVariantFormat, width: number): string {
  if (!/^[A-Za-z0-9-]{1,64}$/.test(mediaId)) throw new Error("A media id in a served path is letters, digits and hyphens only.");
  return `${MEDIA_ROUTE}/${mediaId}/${width}.${format}`;
}

function variantSet(mediaId: string, format: StockVariantFormat): StockVariantSet {
  return Object.fromEntries(STOCK_VARIANT_WIDTHS.map((w) => [w, stockVariantPath(mediaId, format, w)])) as unknown as StockVariantSet;
}

/** The largest variant is 1920 wide; the library floors (2400 wide minimum) mean it is never upscaled. */
function intrinsicSize(width: number, height: number): { width: number; height: number } {
  const w = STOCK_VARIANT_WIDTHS[STOCK_VARIANT_WIDTHS.length - 1]!;
  return { width: w, height: Math.round((w * height) / width) };
}

function stockImageFor(position: StockPosition, mediaId: string, photo: StockLibraryPhoto, credit: StockImage["credit"], alt: string): StockImage {
  const size = intrinsicSize(photo.width, photo.height);
  return {
    source: "stock",
    kind: position.kind,
    mediaId,
    positionId: position.id,
    width: size.width,
    height: size.height,
    alt,
    variants: { avif: variantSet(mediaId, "avif"), webp: variantSet(mediaId, "webp") },
    credit,
  };
}

/* -------------------------------------------------------------------------- */
/* The pick                                                                   */
/* -------------------------------------------------------------------------- */

/** ADR-0010 rendezvous: the tenant's identity picks, ties on the row id, never set order. */
export function rendezvousPick<T extends { readonly id: string }>(seed: string, positionId: string, rows: readonly T[]): T | null {
  let best: T | null = null;
  let bestWeight = -1;
  for (const row of rows) {
    const weight = hash32(`${seed}:${positionId}:${row.id}`);
    if (weight > bestWeight || (weight === bestWeight && best !== null && row.id < best.id)) {
      best = row;
      bestWeight = weight;
    }
  }
  return best;
}

/** Why a library row may not be a candidate for this tenant, or null. */
export function candidateProblem(
  photo: StockLibraryPhoto,
  pack: PackId,
  kind: StockSlotKind,
  facts: BusinessFacts,
  lookup: SubjectLookup = defaultSubjectLookup,
): string | null {
  if (photo.pack !== pack) return `row ${photo.id} is for pack ${photo.pack}`;
  if (photo.kind !== kind) return `row ${photo.id} is kind ${photo.kind}`;
  const subject = lookup(pack, photo.subjectId);
  if (!subject || !subject.eligibleKinds.includes(kind)) return `row ${photo.id}: subject ${photo.subjectId} is not on the ${pack} allowlist for ${kind}`;
  if (photo.altText !== subject.alt) return `row ${photo.id}: alt is not the subject's template`;
  const alt = stockAltProblem(photo.altText, facts);
  if (alt) return `row ${photo.id}: ${alt}`;
  return t1Conflict(subject, facts);
}

/**
 * The placement step. Returns no stock, and makes no store call, when the
 * pack maps no position on a page this site has, or the library holds no
 * approved photo for it.
 */
export async function placeStock(
  input: StockPlacementInput,
  port: StockLibraryPort,
  lookup: SubjectLookup = defaultSubjectLookup,
): Promise<StockPlacement> {
  const pagesByPath = new Map(input.pages.map((p) => [p.path, p]));
  const positions = STOCK_POSITIONS[input.pack].filter((p) => pagesByPath.has(p.page));
  if (positions.length === 0) return NONE;

  const skipped: StockSkip[] = [];
  const kinds = [...new Set(positions.map((p) => p.kind))];
  const library = new Map<StockSlotKind, StockLibraryPhoto[]>();
  for (const kind of kinds) {
    const rows = await port.listApproved(input.pack, kind);
    const eligible: StockLibraryPhoto[] = [];
    for (const raw of rows) {
      const parsed = StockLibraryPhoto.safeParse(raw);
      if (!parsed.success) {
        skipped.push({ positionId: "*", reason: `a library row did not parse: ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}` });
        continue;
      }
      const problem = candidateProblem(parsed.data, input.pack, kind, input.facts, lookup);
      if (problem) {
        skipped.push({ positionId: "*", reason: problem });
        continue;
      }
      eligible.push(parsed.data);
    }
    library.set(kind, eligible);
  }

  const images: StockImage[] = [];
  const media: StockPlacedMedia[] = [];
  const usedPhotos = new Set<string>();
  const pagesWithBand = new Set<string>();

  for (const position of positions) {
    const skip = (reason: string) => skipped.push({ positionId: position.id, reason });
    if (pagesWithBand.has(position.page)) {
      skip("this page already carries a stock band");
      continue;
    }
    if (pagesWithBand.size >= STOCK_MAX_PAGES) {
      skip(`stock already sits on ${STOCK_MAX_PAGES} pages`);
      continue;
    }
    const candidates = (library.get(position.kind) ?? []).filter((p) => !usedPhotos.has(p.id));
    const pick = rendezvousPick(input.seed, position.id, candidates);
    if (!pick) {
      if ((library.get(position.kind) ?? []).length > 0) skip("no approved photo left that clears T1 and the alt rule");
      continue;
    }

    const page = pagesByPath.get(position.page)!;
    const credit = { photographerName: pick.photographerName, pageUrl: pick.providerPageUrl };
    const provisional = stockImageFor(position, "pending", pick, credit, pick.altText);
    const band = resolveStockBand(input.pack, page, input.facts, [provisional]);
    if (!band || band.position.id !== position.id) {
      skip("the position does not resolve on this page (a neighbour is cut, unsafe, or carries a claim)");
      continue;
    }

    let placed: StockPlacedMedia;
    try {
      const result = await port.place(input.slug, pick.id);
      const parsed = StockPlacedMedia.safeParse(result.media);
      if (!parsed.success) {
        skip(`the placed media row did not parse: ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}`);
        continue;
      }
      placed = parsed.data;
    } catch (error) {
      skip(`the place call failed: ${error instanceof Error ? error.name : "unknown error"}`);
      continue;
    }
    if (
      placed.stockPhotoId !== pick.id ||
      placed.providerPhotoId !== pick.providerPhotoId ||
      placed.altText !== pick.altText ||
      placed.photographerName !== pick.photographerName ||
      placed.providerPageUrl !== pick.providerPageUrl ||
      !placed.storagePath.startsWith(`stock-photos/${pick.id}/`)
    ) {
      skip("the placed media row does not match the library row it was minted from");
      continue;
    }

    const image = stockImageFor(
      position,
      placed.id,
      pick,
      { photographerName: placed.photographerName, pageUrl: placed.providerPageUrl },
      placed.altText,
    );
    const problem = stockImageProblem(image);
    if (problem) {
      skip(`the renderer would refuse the image: ${problem}`);
      continue;
    }

    images.push(image);
    media.push(placed);
    usedPhotos.add(pick.id);
    pagesWithBand.add(position.page);
  }

  return { images, media, skipped };
}

/* -------------------------------------------------------------------------- */
/* Proof inputs: stock is never proof                                         */
/* -------------------------------------------------------------------------- */

const OWNER_SLOT_KINDS: readonly SlotKind[] = ["hero", "job_before", "job_after", "crew", "person", "interior", "exterior", "product"];

function isOwnerPlacement(image: PlacedImage): boolean {
  if (image.source !== "owner") return false;
  const owner = image as { slotKind?: unknown; slotId?: unknown };
  return (
    typeof owner.slotId === "string" &&
    !owner.slotId.startsWith(STOCK_SLOT_PREFIX) &&
    typeof owner.slotKind === "string" &&
    (OWNER_SLOT_KINDS as readonly string[]).includes(owner.slotKind)
  );
}

/**
 * The owner slot ids a set of placed images fills, for `readiness` and a
 * pack's required proof (INV-29 bound 5). Stock contributes nothing, whatever
 * fields a hand-built object carries: the discriminant decides, and an owner
 * arm claiming a `stock:` slot is refused too.
 */
export function ownerSlotIdsFrom(images: readonly PlacedImage[]): Set<string> {
  const out = new Set<string>();
  for (const image of images) {
    if (isOwnerPlacement(image)) out.add((image as { slotId: string }).slotId);
  }
  return out;
}

/**
 * `canPublishCityPage`'s `localPhoto` for a city (INV-15, INV-29 bound 5):
 * true only for an owner photo recorded as taken in that city. A stock photo
 * is never local to anywhere, so it never counts, even carrying a town.
 */
export function localPhotoFor(city: string, images: readonly (PlacedImage & { readonly town?: string })[]): boolean {
  const want = city.trim().toLowerCase();
  if (want.length === 0) return false;
  return images.some((image) => isOwnerPlacement(image) && (image.town ?? "").trim().toLowerCase() === want);
}

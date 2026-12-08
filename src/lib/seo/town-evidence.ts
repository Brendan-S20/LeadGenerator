import { townName } from "@/lib/geo/us-states";
import type { BusinessFacts, TownEvidence } from "@/lib/schemas/site";

/**
 * Issue #487: the per-town evidence behind a town page, and the one rule for
 * when it counts. INV-15, docs/08-seo-standard.md section 4: a town page
 * carries material that find-and-replace could not have produced, so an entry
 * that is too thin, or that repeats another town's words, is no evidence.
 *
 * Pure and dependency free: the QA gate, the renderer and the pipeline read it.
 */

/** Where town pages live. A page elsewhere is never drawn from town evidence. */
export const TOWN_PAGE_PREFIX = "/areas/";

export const TOWN_EVIDENCE_MIN = Object.freeze({ job: 40, detail: 30, review: 20 });

export function townSlug(value: string): string {
  return value
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function townPagePath(town: string): string | null {
  const slug = townSlug(town);
  return slug === "" ? null : `${TOWN_PAGE_PREFIX}${slug}`;
}

/** The service-area town a `/areas/<town>` path is exactly for, or undefined. */
export function townOfPath(path: string, serviceArea: readonly string[]): string | undefined {
  return serviceArea.find((town) => townPagePath(town) === path);
}

/** The words of an entry with every town name and punctuation taken out, so a swapped town name reads as the same text. */
function comparable(text: string, serviceArea: readonly string[]): string {
  let out = `-${townSlug(text)}-`;
  // Issue #524: a town stored as "City, ST" is also taken out as the bare "City" its copy writes.
  const names = serviceArea.flatMap((town) => [town, townName(town)]);
  for (const town of names.map(townSlug).sort((a, b) => b.length - a.length)) {
    if (town) out = out.split(`-${town}-`).join("-");
  }
  return out;
}

/** This town's evidence when it is enough to publish from, else null. */
export function usableTownEvidence(facts: BusinessFacts, town: string): TownEvidence | null {
  const entries = facts.townEvidence ?? [];
  const slug = townSlug(town);
  const entry = entries.find((e) => townSlug(e.town) === slug);
  if (!entry || slug === "") return null;
  if (entry.job.trim().length < TOWN_EVIDENCE_MIN.job) return null;
  if (entry.detail.trim().length < TOWN_EVIDENCE_MIN.detail) return null;
  if (entry.review.body.trim().length < TOWN_EVIDENCE_MIN.review) return null;
  const area = facts.serviceArea;
  const repeats = entries.some(
    (other) =>
      townSlug(other.town) !== slug &&
      (comparable(other.job, area) === comparable(entry.job, area) ||
        comparable(other.detail, area) === comparable(entry.detail, area) ||
        comparable(other.review.body, area) === comparable(entry.review.body, area)),
  );
  return repeats ? null : entry;
}

/** The review a town page draws: its own town's, and only at its `/areas/` address. */
/**
 * Issue #487: the photo the owner picked for this town page, as the confirmed
 * facts a build renders from name it. Only a well-formed gallery id; the serve
 * path checks it is this tenant's approved, granted, unheld upload.
 */
export function townPhotoIdFor(facts: BusinessFacts, path: string): string | null {
  if (facts.sample === true) return null;
  const town = townOfPath(path, facts.serviceArea);
  if (town === undefined || usableTownEvidence(facts, town) === null) return null;
  const id = (facts.townEvidence ?? []).find((e) => townSlug(e.town) === townSlug(town))?.photo?.mediaId;
  return id && TOWN_PHOTO_ID.test(id) ? id : null;
}

const TOWN_PHOTO_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The stored town page's photo slot: written at build, filled or removed at serve. */
export const TOWN_PHOTO_MARK = /<!--town-photo:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}) ([^<>]{1,240})-->/;

export function townReviewFor(facts: BusinessFacts, path: string): TownEvidence["review"] | null {
  const town = townOfPath(path, facts.serviceArea);
  return town === undefined ? null : (usableTownEvidence(facts, town)?.review ?? null);
}

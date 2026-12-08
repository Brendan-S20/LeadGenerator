import { TOWN_EVIDENCE_LIMITS } from "@/lib/schemas/town-evidence-limits";
import { TOWN_EVIDENCE_MIN } from "@/lib/seo/town-evidence";

/** Issue #487: the words of the town page step on /account. Client safe. */

export const TOWN_HEADING = "Pages for the towns you serve";
export const TOWN_INTRO =
  "A town gets its own page only when you give us something real from that town: a job you did there, one thing that is true of working there, and what a customer there said. We print your words as you type them.";
export const TOWN_NO_AREA_LINE = "We have no service area on record, so there are no towns to add yet.";
export const TOWN_ATTEST_LINE =
  "This job and this detail are real. The review is the customer's own words, they agreed to be named, and I did not write it for them or pay for it. Any photo I picked was taken in this town.";
/** ADR-0041: a paid fact change goes live only after a rebuilt draft and the owner's confirmation. */
export const TOWN_SAVED_LINE =
  "Saved. The page is not on your site yet. We rebuild your site, then ask you to check your facts here. It goes live when you confirm them.";
export const TOWN_REMOVED_LINE = "Removed. We rebuild your site, then ask you to check your facts here. The page comes off when you confirm them.";

export const TOWN_LABELS = {
  job: "A job you did there",
  detail: "Something true about working there",
  review: "What a customer there said",
  author: "Their name, as they agreed to show it",
  rating: "Their star rating",
  photo: "A photo from this town (optional)",
} as const;

export const TOWN_HELP = {
  job: `What was wrong and what you did. At least ${TOWN_EVIDENCE_MIN.job} characters. Short sentences work best.`,
  detail: `The houses, the roads, the weather, a local rule. At least ${TOWN_EVIDENCE_MIN.detail} characters.`,
  review: `Copy it word for word. At least ${TOWN_EVIDENCE_MIN.review} characters.`,
  author: "For example: Dana K.",
  photo: "Pick one of your approved photos taken in this town. Only photos you sent us and we approved are listed.",
} as const;

/** One of the owner's approved photos, as the town form lists it. */
export interface TownPhotoOption {
  readonly mediaId: string;
  readonly alt: string;
}

export const TOWN_NO_PHOTO_LINE = "No photo";
export const TOWN_PHOTO_REFUSED_LINE = "That photo is not one of your approved photos. Pick another, or choose no photo.";

export const TOWN_MAX = TOWN_EVIDENCE_LIMITS;

export interface TownValues {
  readonly job: string;
  readonly detail: string;
  readonly review: string;
  readonly author: string;
  readonly rating: string;
  readonly photo: string;
}

export type TownFormState =
  | { readonly kind: "idle" }
  | { readonly kind: "saved" }
  | { readonly kind: "removed" }
  /** What was typed comes back, so a refusal never costs the owner their words. */
  | { readonly kind: "error"; readonly message: string; readonly values?: TownValues; readonly field?: keyof TownValues | "attest" };

export const TOWN_UNAVAILABLE_LINE = "We could not save this just now. Nothing changed. Try again in a little while.";
export const TOWN_NOT_OFFERED_LINE = "That town is not one your plan can add a page for. Reload this page and try again.";

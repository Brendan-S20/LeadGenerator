import type { PackId } from "@/lib/industry/packs";
import { LIVE_OWNER_PHOTOS_PER_TENANT, PHOTO_LINK_MAX_PHOTOS, PHOTO_LINK_TTL_DAYS, PHOTOS_PER_SLOT } from "./token";

/**
 * Every word the owner photo surface shows, in one module. ADR-0019
 * decisions 2 and 4; docs/copy-funnel-spec.md section 9 (growth, 179a861).
 *
 * APPROVED. The consent text is `site_photos` wording version 1, approved
 * verbatim by the compliance office (docs/03-compliance.md, INV-14, ruling
 * 2026-09-25, commit 990324a), and the INV-1 class amendment is applied. The
 * rest of section 9 stands as reviewed copy, with the one 9.6 line the ruling
 * changed. The consent text below is the evidence every grant records
 * (INV-1): edit it only as a new wording version, which the office approves
 * first, and bump `PHOTO_CONSENT_WORDING_VERSION` in the same commit.
 * `copy.test.ts` pins the template to its version, so an edit without a bump
 * fails.
 *
 * WORDING VERSION. Every grant records the version it was given under. A
 * reopened link skips the consent only when its grant is unrevoked, was given
 * for the same tenant and account as the link, and records the current
 * version (the ruling's rule 1); otherwise the consent shows again and Agree
 * writes a new grant. The old grant is never touched (append-only, ADR-0004),
 * and each media row keeps the grant it was sent under (rule 3). A business
 * name change alone does not bump the version (rule 2).
 *
 * REAL OWNERS. The ruling's conditions U1 to U7 gate slice A reaching a real
 * owner. Two are not met by anything in slice A: U2's watched reply-to on the
 * link email, and U7's recommended link email being the one sent, both of
 * which arrive with the transactional link email (slice B). Until they are,
 * `REAL_OWNER_LINK_CONDITIONS` below keeps them false and the mint CLI refuses
 * to mint against the database (`DATA_BACKEND=postgres`) unless the operator
 * states, by flag, that the link is not for a real owner.
 */

/** The approved `site_photos` consent wording version. */
export const PHOTO_CONSENT_WORDING_VERSION = 1;

/** The ruling's conditions no slice A code can meet. Flip each in the commit that meets it. */
export const REAL_OWNER_LINK_CONDITIONS = {
  /** U2: the link email's reply-to is a watched inbox, asserted by test on the send. */
  u2WatchedReplyTo: false,
  /** U7: the recommended link email (spec 9.7) is the one sent. */
  u7RecommendedLinkEmail: false,
} as const;

export function realOwnerConditionsMet(): boolean {
  return Object.values(REAL_OWNER_LINK_CONDITIONS).every(Boolean);
}

/**
 * Spec 9.5's "We'll email you when they're up". The ruling keeps it: photos
 * cannot go up before slice B, and slice B's promote does not merge without
 * the "your photos are up" email, so the sentence is true by construction.
 * Kept as a constant so it can still be cut in one edit if that ever changes.
 */
export const DONE_PROMISES_EMAIL = true;

// ------------------------------------------------------------ 9.1 and 9.2

export const tabTitle = (business: string) => `Photos for ${business}`;

export const titleLine = (requiredCount: number) => `${requiredCount} photos for your site`;

export const EXPLAINER =
  "Northlight sent you this link so the empty photo frames on your site can show your real work. No account or password needed.";

export const CONSENT_HEADING = "Before you send anything";

/**
 * The consent, as rendered. This exact text, with the business name filled,
 * is the grant's evidence (ADR-0019 decision 4). Two paragraphs.
 */
export function consentParagraphs(business: string): readonly [string, string] {
  return [
    `Every photo you send us stays yours. Tapping Agree gives Northlight permission to keep copies, sized and cropped to fit, and show them on ${business}'s website and its private preview. Nowhere else. Ask, and we take any photo down.`,
    "Only send photos you took or have the right to share. A photo a customer or a photographer took is theirs, even when it shows your work, so ask them first. Anyone you can recognize in a photo has to be OK with being on your site. Tapping Agree tells us both are true.",
  ];
}

export const AGREE_BUTTON = "Agree and add photos";
export const AGREE_SMALL_LINE = "No photo leaves your phone until you pick it.";

export const WELCOME_BACK = "Welcome back. What you already sent is marked below.";

// ----------------------------------------------------------------- 9.3

export const ASK_HEADING = "What helps most";

const PACK_LINES: Readonly<Record<PackId, string>> = {
  trades_replacement: "Jobs you finished, your crew at work, your truck, and you.",
  trades_emergency: "Your truck with the name on it, your crew mid-job, and you.",
  auto_marine: "Your bays, your techs, the front of the shop, and you.",
  showroom_retail: "The showroom floor, the front door, and you.",
  professional_b2b: "The people clients meet, and the room where you meet them.",
  medical_dental: "The doctor, the team, and the rooms patients see. No patients in any photo.",
};

export const askLine = (pack: PackId) => `Photos only you have: ${PACK_LINES[pack]} Straight from your camera roll is fine.`;

export const startLine = (requiredCount: number) => `Start with the ${requiredCount} marked required. The rest are optional.`;

export const OPTIONAL_MARK = "optional";
export const REQUIRED_MARK = "required";

/** The no-JavaScript fallback's one button per row. */
export const SEND_BUTTON = "Send this photo";

export const LOCATION_SMALL_PRINT = "We remove the location data from every photo before we keep it.";

// ----------------------------------------------------------------- 9.4

export const SENT = "Sent.";
export const SENT_ROW_FULL = "Sent. That's the most for this one.";

export const progressLine = (filled: number, requiredCount: number) =>
  `${filled} of ${requiredCount} required photos sent.`;

export const allRequiredLine = (requiredCount: number) =>
  `All ${requiredCount} sent. Add more if you like, or tap I'm done.`;

/** Spec 9.4's refusal table, one line per case. The left side names the case, never a code. */
export const REFUSAL_LINES = {
  not_a_photo: "That file isn't a photo we can use. Pick one from your camera roll.",
  too_big_to_send: "That photo is too big to send from this page. Try a different one.",
  too_small:
    "That photo is too small to look sharp on your site. Try the original from your camera roll. Photos saved from a text or a website are usually shrunk.",
  too_many_pixels: "That image is too large for us to use. Try a regular photo from your phone.",
  slot_full: `That spot already has ${PHOTOS_PER_SLOT} photos, the most it takes.`,
  link_full: `That's ${PHOTO_LINK_MAX_PHOTOS} photos, the most one link takes. Tap I'm done, and ask us for a new link if you have more.`,
  business_full: `Your site already has ${LIVE_OWNER_PHOTOS_PER_TENANT} photos, the most we hold. Tell us which ones to take down and we'll make room.`,
  duplicate: "You already sent this one. It's in.",
  our_side: "Something went wrong on our end. Try again in a minute.",
  /** Not in the spec's table: a post with no file picked. Platform wording, plain; flagged for growth. */
  no_file: "Pick a photo first, then tap Send this photo.",
} as const;

export type RefusalCase = keyof typeof REFUSAL_LINES;

// ----------------------------------------------------------------- 9.5

export const DONE_BUTTON = "I'm done";
export const DONE_SMALL_LINE = "This closes the link.";

export const finishAnywayLine = (filled: number, requiredCount: number) =>
  `${filled} of ${requiredCount} sent. The frames without a photo stay as they are until you send one. Finish anyway?`;
export const FINISH_ANYWAY_BUTTON = "Finish anyway";
export const KEEP_GOING_BUTTON = "Keep going";

export const DONE_HEADING = "That's it.";

export function doneParagraphs(): readonly string[] {
  const review = DONE_PROMISES_EMAIL
    ? "We look at every photo before it goes on your site, and we may not use all of them. We'll email you when they're up."
    : "We look at every photo before it goes on your site, and we may not use all of them.";
  return [
    review,
    "Want a photo taken down, now or later? Reply to the email this link came in, and it comes down.",
    "This link is closed now. If you find more photos, ask us for a new link.",
  ];
}

// ----------------------------------------------------------------- 9.6

/**
 * The one refusal page: expired, done, revoked, superseded, full and unknown
 * links all get exactly this, with no business name and no reason specific
 * to the link (spec 9 rule 5, ADR-0008's plain-words 404).
 */
export const DEAD_LINK_TAB = "Link not working";
export const DEAD_LINK_HEADING = "This link doesn't work anymore.";
export const deadLinkParagraphs = (): readonly string[] => [
  `Photo links only work for a while, ${PHOTO_LINK_TTL_DAYS} days at most, and they close once you tap I'm done. Closing a link doesn't delete anything you already sent, and it's all still yours.`,
  "For a new link, reply to the email this one came in. If you typed it in, check it against the email.",
];

/** Not in the spec: uploads switched off on this deployment (no storage wired). Platform wording; flagged for growth. */
export const UNAVAILABLE_HEADING = "Photo uploads are not switched on yet.";
export const UNAVAILABLE_LINE = "Nothing was sent. Try this link again later.";

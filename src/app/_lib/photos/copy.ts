import type { PackId } from "@/lib/industry/packs";
import { LIVE_OWNER_PHOTOS_PER_TENANT, PHOTO_LINK_MAX_PHOTOS, PHOTO_LINK_TTL_DAYS, PHOTOS_PER_SLOT } from "./token";

/**
 * Every word the owner photo surface shows, in one module. ADR-0019
 * decisions 2 and 4; docs/copy-funnel-spec.md section 9 (growth, 179a861).
 *
 * APPROVED. The consent text is `site_photos` wording version 2, approved
 * verbatim by the compliance office (docs/03-compliance.md, INV-14, ruling
 * 2026-09-27, wording version 2: version 1 with "Northlight" replaced by
 * "CustomerReady", once, and nothing else; applied on Brendan's written
 * "Apply consent v2", 2026-09-27). Version 1 (ruling 2026-09-25, commit
 * 990324a) is retired for new grants and stays pinned in `copy.test.ts` as
 * the record of what a version 1 grant recorded. The INV-1 class amendment is
 * applied. The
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
 * REAL OWNERS. The ruling's conditions U1 to U7 gate a link reaching a real
 * owner. U2 (the watched reply-to on the link email) and U7 (the recommended
 * link email is the one sent) are proven mechanically: the provider's closed
 * template union requires the reply-to on both photo emails, and the 9.7
 * text is pinned through the provider (`providers/email/photo-emails.test.ts`)
 * and through the mint (`cli.test.ts`). They are also proven by delivery: SMTP
 * is the live transactional sender, and one photo-link email, sent on
 * Brendan's approval of 2026-11-14 to the bot test inbox for a cr-test-
 * tenant, was really delivered with Reply-To set to the watched support inbox
 * (`CONTACT_INBOX` in launch-flags.ts, spelled only there, issue #26) and
 * subject "Photos for your site" (spec 9.7). Product
 * checked the headers and posted them on issue #66:
 * https://github.com/Brendan-S20/LeadGenerator/issues/66#issuecomment-6889057492
 * The flip rule is in comments 6808794550 (what closes U2 and U7) and
 * 6878389248 (Brendan's decision for the one send). So both are TRUE.
 * The database path still mints only when the link email can be sent, with a
 * configured sender and a well-formed watched reply-to, and never prints a
 * link (`cli.ts`, `ops/photo-link-send.ts`).
 */

/** The approved `site_photos` consent wording version, the one every new grant records. */
export const PHOTO_CONSENT_WORDING_VERSION = 2;

/**
 * The ruling's delivery conditions. Proven mechanically and by a delivered
 * link email (see above): a reply-to on an email nobody receives is not a
 * takedown channel, so U2 and U7 were flipped only with the delivered proof
 * on issue #66 (comment 6889057492).
 */
export const REAL_OWNER_LINK_CONDITIONS = {
  /** U2: the link email's reply-to is a watched inbox, on an email that is really delivered. */
  u2WatchedReplyTo: true,
  /** U7: the recommended link email (spec 9.7) is the one really delivered. */
  u7RecommendedLinkEmail: true,
  /**
   * G1, the compliance review of #66 (finding 1): a photo that shows only
   * through the owner's gallery (`owner_gallery_pairs`, issue #66) and is
   * then withdrawn or loses its grant writes its `site_photos` action_log row
   * and sends the B5 removal email, with the pair line for its partner, as a
   * served photo does. Until the withdraw path treats a gallery photo as
   * served, no real owner may have one. Flipped in the commit that does that:
   * issue #133, `src/app/_lib/owner-gallery/takedown.ts` read by the promote's
   * step 1c (`PromoteDeps.gallery`), proven by `owner-gallery/takedown.test.ts`.
   */
  g1GalleryTakedownLedger: true,
} as const;

export type RealOwnerLinkConditions = { readonly [K in keyof typeof REAL_OWNER_LINK_CONDITIONS]: boolean };

/**
 * True only when every condition holds. The parameter exists for tests of the
 * gate itself; production reads the constants above.
 */
export function realOwnerConditionsMet(conditions: RealOwnerLinkConditions = REAL_OWNER_LINK_CONDITIONS): boolean {
  return Object.values(conditions).every(Boolean);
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
  "CustomerReady sent you this link so the empty photo frames on your site can show your real work. No account or password needed.";

export const CONSENT_HEADING = "Before you send anything";

/**
 * The consent, as rendered. This exact text, with the business name filled,
 * is the grant's evidence (ADR-0019 decision 4). Two paragraphs.
 */
export function consentParagraphs(business: string): readonly [string, string] {
  return [
    `Every photo you send us stays yours. Tapping Agree gives CustomerReady permission to keep copies, sized and cropped to fit, and show them on ${business}'s website and its private preview. Nowhere else. Ask, and we take any photo down.`,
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
  apparel_print: "Your printed work, the press or machine running, the counter, and you.",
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
  /** INV-28 ruling 2026-09-27 (sprint gg) item 6: `countLive` counts pending rows too, so not "your site already has", and not "take down". */
  business_full: `We already have ${LIVE_OWNER_PHOTOS_PER_TENANT} photos for your site, the most we hold. Tell us which ones to remove and we'll make room.`,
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

// ----------------------------------------------------------------- 9.7

/** Both emails are plain text: a subject and paragraphs, sent as written. */
export interface EmailCopy {
  readonly subject: string;
  readonly paragraphs: readonly string[];
}

/** The sign-off both emails carry. Spec 9.7: outside the word count, as in section 3. */
export const EMAIL_SIGNATURE = "Brendan";
export const EMAIL_FOOTER = "CustomerReady, a product of The North.";

/**
 * The link email, spec 9.7's RECOMMENDED variant, verbatim. The INV-14 ruling
 * 2026-09-25 (U7): this is the one sent, and the alternate is not. "Nothing
 * goes up until I've looked at it" is true while Brendan is the operator who
 * approves; when anyone else reviews it becomes "we've", a new copy review.
 * The link sits alone on its own line.
 */
export const LINK_EMAIL_SUBJECT = "Photos for your site";

export function linkEmail(business: string, link: string): EmailCopy {
  return {
    subject: LINK_EMAIL_SUBJECT,
    paragraphs: [
      `Hi, here's the link to send photos for ${business}'s site from your phone:`,
      link,
      "Every photo you send us stays yours, and nothing goes up until I've looked at it.",
      EMAIL_SIGNATURE,
      EMAIL_FOOTER,
    ],
  };
}

// --------------------------------------------------------- 9.5's promise

/**
 * The photos email: the promise in 9.5's done state ("We'll email you when
 * they're up") and the INV-2 notice for the action_log rows a promote writes,
 * whether it put photos up, took them down, or both.
 *
 * APPROVED. Growth's three drafts (B5), approved verbatim by the compliance
 * office, docs/03-compliance.md under the INV-14 ruling's B5 bullet (commit
 * 11b9414). One composer, three branches keyed on the counts: added only,
 * removed only, mixed. Every sentence is present tense and describes the site
 * as it is when the email is sent, so its three conditions bind here:
 *   1. The counts are net per media id against the served map at send time
 *      (`pendingChange` in `./promote.ts`), never summed across rows.
 *   2. The link is only ever the site link: the site's home page, with no
 *      query or only the preview share token `k`. Never a `/u/` upload link,
 *      never a sign-in link. `isSiteLinkOnly` is the check and the composer
 *      throws on anything else, so it cannot emit one.
 *   3. The strings are pinned by `copy.test.ts`, as 9.7 is, and the retired
 *      platform strings are asserted gone.
 * The takedown line rides when a photo went up, and with the pair line. A
 * plain removal carries no takedown invitation; the reply-to still reaches
 * the watched inbox (U2).
 *
 * THE PAIR LINE. docs/03 INV-14, "Ruling 2026-09-27, half a before/after pair
 * withdrawn", item 4, approved verbatim: when the owner asked one half of the
 * served pair down, its partner came off too and was kept. After the site
 * link, one of the two lines below (keyed on which half was asked), then
 * `PHOTOS_TAKEDOWN_LINE`, because a photo he did not ask about is off but
 * kept and may return. The caller decides at send time from a live read of
 * the partner (`pairLineHalf` in `./promote.ts`); the composer refuses a
 * pair line with fewer than 2 removed. It says "came off", never "you
 * asked", and names no id, path or image.
 *
 * Rule 2 of section 9 ("nowhere else"): it links to the site and never
 * carries a photo. Text only; nothing here takes an image, a media id or a
 * storage path.
 */
export const PHOTOS_TAKEDOWN_LINE = "If you want any photo taken down, now or later, reply to this email and tell us which one.";

/** True when `link` is a site link: http(s), the home page, no credentials, no fragment, and no query beyond the share token `k`. */
export function isSiteLinkOnly(link: string): boolean {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  if (url.username || url.password || url.hash || url.pathname !== "/") return false;
  const keys = [...url.searchParams.keys()];
  return keys.length === 0 || (keys.length === 1 && keys[0] === "k" && url.searchParams.getAll("k").length === 1);
}

/** Which half the owner asked down: the before (its after came off too) or the after (its before came off too). */
export type PairLineHalf = "before" | "after";

/** The half-pair ruling's two pair partner lines, approved verbatim. Keyed on the half that was asked. */
export const PAIR_PARTNER_LINES: Readonly<Record<PairLineHalf, string>> = {
  before:
    "One of the photos that came off was a before photo. We show before and after photos only in pairs, so its after photo came off too. We kept the after photo, and it can go back up later next to a new before photo of that job.",
  after:
    "One of the photos that came off was an after photo. We show before and after photos only in pairs, so its before photo came off too. We kept the before photo, and it can go back up later next to a new after photo of that job.",
};

const isAre = (n: number) => (n === 1 ? "is" : "are");

export function photosUpEmail(
  business: string,
  siteLink: string,
  change: { readonly added: number; readonly removed: number },
  pairHalf: PairLineHalf | null = null,
): EmailCopy {
  const { added: n, removed: m } = change;
  if (!Number.isInteger(n) || !Number.isInteger(m) || n < 0 || m < 0 || n + m === 0) {
    throw new Error("The photos email needs a true change: at least one photo up or off.");
  }
  if (pairHalf !== null && m < 2) {
    throw new Error("The pair line needs both halves of the pair counted off: at least 2 photos removed.");
  }
  if (!isSiteLinkOnly(siteLink)) {
    throw new Error("The photos email carries only the site link, never an upload or sign-in link (B5 condition 2).");
  }
  const subject =
    n > 0 && m > 0
      ? `Photos on your site: ${n} up, ${m} off`
      : n > 0
        ? n === 1
          ? "1 of your photos is up"
          : `${n} of your photos are up`
        : m === 1
          ? "1 photo is off your site"
          : `${m} photos are off your site`;
  const opening =
    n > 0 && m > 0
      ? `Hi, ${n} of your photos ${isAre(n)} up on ${business}'s site now, and ${m} ${isAre(m)} off:`
      : n > 0
        ? `Hi, ${n} of your photos ${isAre(n)} up on ${business}'s site now:`
        : `Hi, ${m} of your photos ${isAre(m)} off ${business}'s site now:`;
  return {
    subject,
    paragraphs: [
      opening,
      siteLink,
      ...(pairHalf !== null ? [PAIR_PARTNER_LINES[pairHalf]] : []),
      ...(n > 0 || pairHalf !== null ? [PHOTOS_TAKEDOWN_LINE] : []),
      EMAIL_SIGNATURE,
      EMAIL_FOOTER,
    ],
  };
}

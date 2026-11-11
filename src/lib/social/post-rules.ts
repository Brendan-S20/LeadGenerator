import { unsupportedOffers, type FactsForOffers } from "@/lib/industry/offers";
import type { PackId } from "@/lib/industry/packs";
import { standaloneCopyFindings } from "@/lib/pipeline/qa";
import type { BusinessFacts } from "@/lib/schemas/site";

/**
 * The checks every social post passes before it may post (issue #180), the
 * same whether the owner approves it or the business has chosen auto-post
 * (Brendan, Nov 10 2026: "Auto-posting still runs the same checks on content
 * and platform rules before it posts").
 *
 * Content: the house copy rules (banned phrases, AI tells, the long dash, no
 * rating, no placeholder) and INV-9's offer rule against the confirmed
 * record, the checks the owner's offer banner already passes.
 *
 * Platform: each channel's own limits.
 *   google     1500 characters (Business Profile local post summary limit),
 *              and no phone number in the text: Google's posts content
 *              policy rejects one, and the profile already carries it.
 *   facebook   5000 characters, our own ceiling well under Facebook's.
 *   instagram  2200 characters and at most 30 hashtags (Instagram's caption
 *              limits), and a photo: Instagram takes no post without one.
 *
 * Each violation is a code with one fixed sentence for the owner
 * (`POST_VIOLATION_LINES` in the app copy), so a refusal can travel in a
 * redirect.
 */

export const SOCIAL_CHANNELS = ["google", "facebook", "instagram"] as const;
export type SocialChannel = (typeof SOCIAL_CHANNELS)[number];
export const isSocialChannel = (v: unknown): v is SocialChannel => typeof v === "string" && (SOCIAL_CHANNELS as readonly string[]).includes(v);

export const CHANNEL_TEXT_MAX: Readonly<Record<SocialChannel, number>> = { google: 1500, facebook: 5000, instagram: 2200 };
export const INSTAGRAM_HASHTAG_MAX = 30;

export const POST_VIOLATIONS = ["empty", "too_long", "photo_required", "hashtags", "phone", "link", "phrase", "dash", "rating", "placeholder", "record", "incentive"] as const;
export type PostViolation = (typeof POST_VIOLATIONS)[number];
export const isPostViolation = (v: unknown): v is PostViolation => typeof v === "string" && (POST_VIOLATIONS as readonly string[]).includes(v);

export interface PostCheckInput {
  readonly channel: SocialChannel;
  readonly text: string;
  readonly photoMediaId: string | null;
  readonly linkUrl: string | null;
}

export interface PostCheckContext {
  /** The tenant's confirmed record. Null skips the record check only; every other rule still runs. */
  readonly facts: BusinessFacts | null;
  readonly packId?: PackId;
  readonly now?: Date;
}

// North American numbers in the forms people type them.
const PHONE = /(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/;
const HASHTAG = /(^|\s)#[\p{L}\p{N}_]+/gu;

/**
 * INV-4: no reward tied to a review. A review, star or rating word within a
 * few words of a value word (off, %, $, free, discount, gift, entry, raffle,
 * coupon, prize, credit) blocks, in either order. 16 CFR 465 and Google's
 * contribution policy. Compliance condition F3 on PR #189.
 */
const REVIEW_WORD = String.raw`\b(?:reviews?|reviewing|stars?|ratings?|rate us|testimonials?|feedback)\b`;
const VALUE_WORD = String.raw`(?:\$\s?\d|\d+\s?%|\b(?:off|free|discount\w*|gifts?|gift cards?|entry|entries|raffle\w*|coupons?|prizes?|credits?|rewards?|giveaway)\b)`;
const INCENTIVE = new RegExp(`${REVIEW_WORD}(?:\\W+\\w+){0,8}?\\W*${VALUE_WORD}|${VALUE_WORD}(?:\\W+\\w+){0,8}?\\W*${REVIEW_WORD}`, "i");

/** True when the text ties something of value to a review or rating (INV-4). Also used on the owner's blog. */
export function reviewIncentive(text: string): boolean {
  return INCENTIVE.test(text);
}

function reasonOf(rule: string): PostViolation {
  if (rule === "style em-dash") return "dash";
  if (rule === "INV-9 rating-in-copy") return "rating";
  if (rule === "placeholder-text") return "placeholder";
  return "phrase";
}

export function checkPost(input: PostCheckInput, ctx: PostCheckContext): PostViolation[] {
  const out: PostViolation[] = [];
  const add = (v: PostViolation) => {
    if (!out.includes(v)) out.push(v);
  };
  const text = input.text.trim();
  if (text.length === 0) add("empty");
  if (text.length > CHANNEL_TEXT_MAX[input.channel]) add("too_long");
  if (input.channel === "instagram") {
    if (!input.photoMediaId) add("photo_required");
    if ((text.match(HASHTAG) ?? []).length > INSTAGRAM_HASHTAG_MAX) add("hashtags");
  }
  if (input.channel === "google" && PHONE.test(text)) add("phone");
  if (input.linkUrl !== null && !/^https:\/\/[^\s"<>]+$/.test(input.linkUrl)) add("link");
  if (reviewIncentive(text)) add("incentive");
  if (text.length > 0) {
    for (const f of standaloneCopyFindings(text, "social", ctx.packId)) add(reasonOf(f.rule));
    if (ctx.facts) {
      const record: FactsForOffers = { ...ctx.facts };
      for (const hit of unsupportedOffers(text, record, ctx.now ?? new Date())) add(hit.claim === "rank" ? "phrase" : "record");
    }
  }
  return out;
}

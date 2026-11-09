/**
 * Draft rules for owner replies to Google reviews. Issue #69.
 *
 * A reply posts under the owner's name, so every draft, model written or owner
 * edited, is checked here before it can be approved. The rules come from the
 * issue scope and the house rules in CLAUDE.md:
 *
 * - No promises (refunds, redos, guarantees, "we will make it right").
 * - No discounts, coupons or anything of value. INV-4 forbids incentives tied
 *   to reviews, and an offer in a public reply reads as one.
 * - No admission of fault or liability.
 * - No customer personal details beyond the first name Google shows: no email,
 *   no phone, no street address, no surname, no job details we hold privately.
 * - No em or en dashes (hard rule 10) and no AI tells (hard rule 11).
 * - Bounded length, never empty.
 *
 * These are pattern checks. They block the plain cases a model or a rushed
 * owner would write; they are not a legal review. A violation blocks approval
 * and names the rule so the /account editor can say what to change.
 */

import { AI_TELLS as QA_AI_TELLS } from "@/lib/pipeline/qa";

export const REPLY_MAX_CHARS = 1000;
export const REPLY_MIN_CHARS = 2;

export type DraftRule =
  | "empty"
  | "too_long"
  | "promise"
  | "discount"
  | "admission_of_fault"
  | "personal_contact"
  | "reviewer_surname"
  | "dash"
  | "ai_tell"
  | "asks_for_review_change";

export interface DraftViolation {
  readonly rule: DraftRule;
  /** The text that tripped the rule, for the editor to highlight. */
  readonly match: string;
}

export interface DraftContext {
  /** The reviewer's name exactly as Google shows it, for example "Dana K." or "Dana Kowalski". */
  readonly reviewerDisplayName?: string | null;
}

const PROMISE = [
  /\bwe(?:['\u2019]ll| will| promise| guarantee)\b[^.!?]{0,40}\b(refund|redo|re-do|fix|replace|repair|make (?:it|this|things) right|come back|send|reimburse|cover)\b/i,
  /\b(?:we )?guarantee(?:d)?\b/i,
  /\bpromise\b/i,
  /\brefund/i,
  /\breimburs/i,
  /\b(?:is|are|be|will be)\s+(?:free|on us)\b/i,
  /\bon us\b/i,
  /\bmoney back\b/i,
  /\bfree of charge\b/i,
  /\bat no (?:extra )?(?:cost|charge)\b/i,
];

const DISCOUNT = [
  /\bdiscount/i,
  /\bcoupon/i,
  /\bpromo(?:tion|tional)?(?: code)?\b/i,
  /\b\d{1,3}\s?% off\b/i,
  /\$\s?\d/,
  /\bgift card/i,
  /\bfree (?:service|visit|inspection|estimate|month|cleaning|oil change)\b/i,
  /\bon the house\b/i,
  /\bcredit (?:to|on) your (?:account|next)\b/i,
];

const ADMISSION = [
  /\b(?:it was|that was|this was) (?:our|my) fault\b/i,
  /\bour fault\b/i,
  /\bwe (?:were|are) (?:at fault|responsible|liable|negligent)\b/i,
  /\bwe (?:made a mistake|messed up|screwed up|dropped the ball|caused)\b/i,
  /\b(?:our|my) (?:mistake|error|negligence)\b/i,
  /\bwe damaged\b/i,
  /\bliab(?:le|ility)\b/i,
];

const PERSONAL_CONTACT = [
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i,
  /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/,
  /\b\d{1,6}\s+(?:[A-Z][a-z]+\s){1,3}(?:St|Street|Ave|Avenue|Rd|Road|Dr|Drive|Ln|Lane|Ct|Court|Blvd|Way)\b/,
  /\b(?:invoice|order|job|ticket|account) (?:#|no\.?|number)\s?\w+/i,
];

/**
 * Hard rule 11. The QA gate's list (shared, so the two cannot drift) plus the
 * filler words issue #69's writing rule names.
 */
const AI_TELLS: readonly RegExp[] = [
  ...QA_AI_TELLS,
  /\bunlock/i,
  /\bseamless/i,
  /\brobust\b/i,
  /\belevate/i,
  /\btestament to\b/i,
];

/** INV-4: a reply never asks the reviewer to change, raise or remove their review. */
const REVIEW_CHANGE = [
  /\b(?:updat|chang|edit|revis|remov|delet|take down|reconsider)\w*[^.!?]{0,30}\b(?:your )?(?:review|rating|stars?|post|feedback|comment)s?\b/i,
  /\b(?:5|five)[- ]stars?\b/i,
];

const DASHES = [String.fromCharCode(0x2014), String.fromCharCode(0x2013)];

function firstMatch(text: string, patterns: readonly RegExp[]): string | null {
  for (const p of patterns) {
    const m = p.exec(text);
    if (m) return m[0];
  }
  return null;
}

/**
 * The surname-like parts of the reviewer's display name: every token after the
 * first that is longer than an initial. "Dana K." yields nothing; "Dana
 * Kowalski" yields "Kowalski".
 */
export function reviewerSurnames(displayName: string | null | undefined): string[] {
  if (!displayName) return [];
  const tokens = displayName.trim().split(/\s+/).slice(1);
  return tokens.map((t) => t.replace(/[^\p{L}'-]/gu, "")).filter((t) => t.length > 1);
}

/** The first name a reply may use, or null when Google shows no usable name. */
export function reviewerFirstName(displayName: string | null | undefined): string | null {
  if (!displayName) return null;
  const first = displayName.trim().split(/\s+/)[0]?.replace(/[^\p{L}'-]/gu, "");
  return first && first.length > 1 ? first : null;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function checkDraft(text: string, ctx: DraftContext = {}): DraftViolation[] {
  const out: DraftViolation[] = [];
  const trimmed = text.trim();
  if (trimmed.length < REPLY_MIN_CHARS) return [{ rule: "empty", match: "" }];
  if (trimmed.length > REPLY_MAX_CHARS) out.push({ rule: "too_long", match: String(trimmed.length) });

  for (const d of DASHES) if (trimmed.includes(d)) out.push({ rule: "dash", match: d });

  const checks: Array<[DraftRule, readonly RegExp[]]> = [
    ["promise", PROMISE],
    ["discount", DISCOUNT],
    ["admission_of_fault", ADMISSION],
    ["personal_contact", PERSONAL_CONTACT],
    ["ai_tell", AI_TELLS],
    ["asks_for_review_change", REVIEW_CHANGE],
  ];
  for (const [rule, patterns] of checks) {
    const m = firstMatch(trimmed, patterns);
    if (m !== null) out.push({ rule, match: m });
  }

  for (const surname of reviewerSurnames(ctx.reviewerDisplayName)) {
    const m = new RegExp(`\\b${escapeRegExp(surname)}\\b`, "iu").exec(trimmed);
    if (m) out.push({ rule: "reviewer_surname", match: m[0] });
  }

  return out;
}

import { EMAIL_FOOTER } from "@/app/_lib/photos/copy";
import { noticeDate as accountNoticeDate } from "@/app/_lib/accounts/notices";

/**
 * The two operator lifecycle notices, composed from their approved, pinned
 * text (docs/03-compliance.md, INV-28 "Ruling 2026-09-27, the transactional
 * notice wording (G1 and slice 6d)", items 2 and 3; ADR-0022 decision 6d).
 *
 * THE PIN. Each notice is approved as a fenced block of `key = value` lines,
 * in order, and pinned by the SHA-256 of those lines joined by one newline.
 * The entries below are that block, in that order: `customer-write-copy.test.ts`
 * renders them as `key = value` lines, reads the block from docs/03 by its
 * marker, asserts the two byte-equal, and asserts the hash equals the pin. A
 * wording change is a new version, a new block and a new pin in docs/03, never
 * an edit here alone. The footer entry is `EMAIL_FOOTER`, imported, never typed.
 *
 * HOW A BLOCK RENDERS. `subject` is the subject line. `body.N` are the
 * paragraphs in order, joined by one blank line. A `body.N` whose value is a
 * single `{slot}` with branches (`slot.branch = text`) is filled by exactly the
 * branch the system fact names; an optional slot with no branch that applies is
 * dropped with its blank line. A single `{slot}` with no branches is an imported
 * sentence (`export_site`, `export_profile`). Every other `{placeholder}` is a
 * system fact. A missing fact throws and nothing is composed: the caller never
 * sends a notice with a hole in it, and the preflight composes once before any
 * billing call so a missing fact refuses before money moves.
 *
 * No free text reaches a customer. The reason is a code from a closed list and
 * maps to exactly its approved `reason_line`; there is no field an operator
 * types into.
 */

export type NoticeEntry = readonly [key: string, value: string];

/** Why an operator paused a plan. The closed list the ruling approved; nothing else is accepted. */
export const PAUSE_REASONS = ["customer_request", "billing_question"] as const;
export type PauseReason = (typeof PAUSE_REASONS)[number];

/** Why an operator canceled a plan. `payment_failed` only when past due and only with timing `immediately`. */
export const CANCEL_REASONS = ["customer_request", "payment_failed"] as const;
export type CancelReason = (typeof CANCEL_REASONS)[number];

export function isPauseReason(value: unknown): value is PauseReason {
  return typeof value === "string" && (PAUSE_REASONS as readonly string[]).includes(value);
}

export function isCancelReason(value: unknown): value is CancelReason {
  return typeof value === "string" && (CANCEL_REASONS as readonly string[]).includes(value);
}

/**
 * `subscription_paused_by_operator`, version 2 (issue #251), in the block's order. Version 1's
 * body.4 said the site stays up; a pause takes the public site down (ADR-0034 decision 9).
 */
export const PAUSE_NOTICE_ENTRIES: readonly NoticeEntry[] = Object.freeze([
  ["subject", "Your CustomerReady plan is paused"],
  ["body.1", "Hi,"],
  ["body.2", "{reason_line}"],
  ["body.3", "You won't be charged for the time it's paused."],
  ["body.4", "Your public site is offline until your plan turns back on. If your site changed while it was paused, it can go back up after you review it. Your private link to the site still works."],
  ["body.5", "{resume_line}"],
  ["body.6", "If you have a question, or this looks wrong, reply to this email."],
  ["body.7", "{test_line}"],
  ["body.8", EMAIL_FOOTER],
  ["reason_line.customer_request", "We paused {business_name}'s {tier_name} plan on {paused_on}, as you asked."],
  [
    "reason_line.billing_question",
    "We paused {business_name}'s {tier_name} plan on {paused_on} while we look into a question about your bill.",
  ],
  [
    "resume_line.until_resumed",
    "To turn your plan back on, reply to this email. Once it's back on, you're charged on your usual billing date again.",
  ],
  [
    "resume_line.resumes_on",
    "Your plan turns back on by itself on {resumes_on}. After that, you're charged on your usual billing date again. To turn it back on sooner, reply to this email.",
  ],
  ["test_line.test", "This is a test. No real card was ever charged."],
] as const);

/** `subscription_canceled_by_operator`, version 3, in the approved block's order. */
export const CANCEL_NOTICE_ENTRIES: readonly NoticeEntry[] = Object.freeze([
  ["subject", "Your CustomerReady plan is canceled"],
  ["body.1", "Hi,"],
  ["body.2", "{reason_line}"],
  ["body.3", "{ends_line}"],
  ["body.4", "{site_line}"],
  ["body.5", "{export_profile}"],
  ["body.6", "{export_site}"],
  ["body.7", "To get your export, or if this looks wrong, reply to this email."],
  ["body.8", "{test_line}"],
  ["body.9", EMAIL_FOOTER],
  ["reason_line.customer_request", "We canceled {business_name}'s {tier_name} plan on {canceled_on}, as you asked."],
  [
    "reason_line.payment_failed",
    "We canceled {business_name}'s {tier_name} plan on {canceled_on} because the payments for it did not go through.",
  ],
  ["ends_line.immediately", "Your plan has ended. You won't be charged again."],
  [
    "ends_line.immediately_separate_bill",
    "Your plan has ended. Your separate bill of {amount} is still due, and we will charge your card for it. After that, you won't be charged again.",
  ],
  ["ends_line.at_period_end", "Your plan ends on {plan_ends_on} and does not renew. If you have an unpaid bill, we still charge your card for it."],
  ["site_line.takedown_scheduled", "Your site stays up until {site_off_on}."],
  ["site_line.up", "Your site is still up. If that changes, we'll email you first."],
  ["site_line.offline", "Your site is offline now."],
  ["test_line.test", "This is a test. No real card was ever charged."],
] as const);

/**
 * The approval flags, the lifecycle twin of `G1_NOTICE_APPROVED`. Each flips to
 * true only in a commit where its entries are proven byte-equal to the approved
 * block and hash to the pin (`customer-write-copy.test.ts`), the composer
 * throws on a missing fact, and the notice sends only after the provider
 * confirmed a change (`customer-write.test.ts`). The preflight refuses
 * `notice_unapproved` while a flag is false. Flipped 2026-09-27, sprint ff wave 2.
 */
export const PAUSE_NOTICE_APPROVED = true;
export const CANCEL_NOTICE_APPROVED = true;

/**
 * The resend reuses the claim flow's issue path, `buildMagicLinkMessage`
 * (`src/app/_lib/accounts/magic-link-email.ts`), which composes the wired
 * `magic_link` payload copy, `MAGIC_LINK_NOTICE_WIRED`: version 2, "It works
 * once and expires in ..." (`MAGIC_LINK_NOTICE_V2`, pin 6ba41739..., INV-28
 * ruling 2026-09-27 sprint gg item 4), pinned by `accounts/notices.test.ts`
 * and again by `customer-write-copy.test.ts`, which also proves the built
 * message carries it. Version 1 (`MAGIC_LINK_NOTICE`) stays approved as the
 * record and is not sent.
 */
export const MAGIC_LINK_NOTICE_APPROVED = true;

// ------------------------------------------------------------------ dates

/**
 * "Sunday, September 27" in the business's own zone (ADR-0033), Eastern when
 * the caller has no facts; the year only when it is not the current one
 * there. One rule for every notice: this is the accounts copy module's
 * `noticeDate`, with an invalid date reported as a missing fact.
 */
export function noticeDate(date: Date, now: Date, timeZone?: string): string {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) throw new NoticeFactMissing("a date");
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) throw new NoticeFactMissing("the current date");
  return accountNoticeDate(date, now, timeZone);
}

// --------------------------------------------------------------- composer

/** A fact the notice needs is absent. Names the fact, never a value. */
export class NoticeFactMissing extends Error {
  readonly name = "NoticeFactMissing";
  constructor(readonly fact: string) {
    super(`The notice cannot be composed: ${fact} is missing.`);
  }
}

export interface ComposedNotice {
  readonly subject: string;
  readonly paragraphs: readonly string[];
  /** The body as sent: the paragraphs joined by one blank line. */
  readonly text: string;
}

const SINGLE_SLOT = /^\{([a-z_]+)\}$/;
const PLACEHOLDER = /\{([a-z_]+)\}/g;

interface RenderInput {
  /** The branch each branched slot takes; null drops an optional slot. */
  readonly branches: Readonly<Record<string, string | null>>;
  /** Whole-paragraph imported sentences; null drops an optional one. */
  readonly sentences: Readonly<Record<string, string | null>>;
  /** Placeholder values. Every one used must be a non-empty string. */
  readonly values: Readonly<Record<string, string>>;
  readonly optional: ReadonlySet<string>;
}

function renderNotice(entries: readonly NoticeEntry[], input: RenderInput): ComposedNotice {
  const map = new Map(entries);
  const subject = map.get("subject");
  if (subject === undefined) throw new NoticeFactMissing("the subject");
  const bodies = entries.filter(([key]) => /^body\.\d+$/.test(key)).sort((a, b) => Number(a[0].slice(5)) - Number(b[0].slice(5)));
  const paragraphs: string[] = [];
  for (const [, value] of bodies) {
    const slot = SINGLE_SLOT.exec(value)?.[1];
    let text = value;
    if (slot !== undefined) {
      const hasBranches = entries.some(([key]) => key.startsWith(`${slot}.`));
      const chosen = hasBranches ? input.branches[slot] : input.sentences[slot];
      if (chosen === undefined) throw new NoticeFactMissing(slot);
      if (chosen === null) {
        if (input.optional.has(slot)) continue;
        throw new NoticeFactMissing(slot);
      }
      if (hasBranches) {
        const branch = map.get(`${slot}.${chosen}`);
        if (branch === undefined) throw new NoticeFactMissing(`${slot}.${chosen}`);
        text = branch;
      } else {
        if (chosen.trim() === "") throw new NoticeFactMissing(slot);
        text = chosen;
      }
    }
    paragraphs.push(fill(text, input.values));
  }
  return { subject: fill(subject, input.values), paragraphs, text: paragraphs.join("\n\n") };
}

function fill(text: string, values: Readonly<Record<string, string>>): string {
  return text.replace(PLACEHOLDER, (_, name: string) => {
    const value = values[name];
    if (typeof value !== "string" || value.trim() === "") throw new NoticeFactMissing(name);
    // A fact is one plain line: a newline or a brace in one would change the
    // notice's shape, which no approved block allows.
    if (/[\r\n{}]/.test(value)) throw new NoticeFactMissing(name);
    return value;
  });
}

function need(value: string | null | undefined, fact: string): string {
  if (typeof value !== "string" || value.trim() === "") throw new NoticeFactMissing(fact);
  return value;
}

export interface PauseNoticeFacts {
  /** From confirmed `business_facts`. */
  readonly businessName: string | null;
  /** Via `tierById`. */
  readonly tierName: string | null;
  readonly reason: PauseReason;
  /** From the provider's confirmation. */
  readonly pausedAt: Date;
  /** The provider's resume date, or null when paused until resumed. */
  readonly resumesAt: Date | null;
  /** The provider's `test` on the billing result. */
  readonly test: boolean;
  readonly now: Date;
  /** The business's own zone (`ownerTimeZone`). Eastern when absent. */
  readonly timeZone?: string;
}

export function composePauseNotice(facts: PauseNoticeFacts): ComposedNotice {
  if (!isPauseReason(facts.reason)) throw new NoticeFactMissing("reason_line");
  return renderNotice(PAUSE_NOTICE_ENTRIES, {
    branches: {
      reason_line: facts.reason,
      resume_line: facts.resumesAt === null ? "until_resumed" : "resumes_on",
      test_line: facts.test ? "test" : null,
    },
    sentences: {},
    values: {
      business_name: need(facts.businessName, "business_name"),
      tier_name: need(facts.tierName, "tier_name"),
      paused_on: noticeDate(facts.pausedAt, facts.now, facts.timeZone),
      ...(facts.resumesAt === null ? {} : { resumes_on: noticeDate(facts.resumesAt, facts.now, facts.timeZone) }),
    },
    optional: new Set(["test_line"]),
  });
}

/**
 * The `site_line` branch. `offline` and `takedown_scheduled` are the two the
 * operator cancel sends (issue #804): `up` stays pinned in the approved block
 * but is never true of a canceled plan (ADR-0034), so the caller never sends it.
 * `takedown_scheduled` is for a live site on a cancel at period end, and states
 * the plan's end date as the day the site comes down.
 */
export type CancelSiteLine = "up" | "offline" | "takedown_scheduled";

export interface CancelNoticeFacts {
  readonly businessName: string | null;
  readonly tierName: string | null;
  readonly reason: CancelReason;
  readonly timing: "immediately" | "at_period_end";
  /** When the cancel was made, from the provider's confirmation. */
  readonly canceledAt: Date;
  /** The provider's `effectiveAt`: when the plan ends. */
  readonly endsAt: Date;
  readonly site: CancelSiteLine;
  /** `immediately` only: the one unpaid bill the plan did not make, as `$25.00`, or absent when nothing is unpaid. */
  readonly separateBill?: string | null;
  /** `EXPORT_SITE` or `EXPORT_SITE_NO_DOMAIN` by the domain record, imported by the caller, never typed. */
  readonly exportSite: string | null;
  /** `EXPORT_PROFILE` only with manager access to a Google Business Profile, else null (dropped). */
  readonly exportProfile: string | null;
  readonly test: boolean;
  readonly now: Date;
  /** The business's own zone (`ownerTimeZone`). Eastern when absent. */
  readonly timeZone?: string;
}

export function composeCancelNotice(facts: CancelNoticeFacts): ComposedNotice {
  if (!isCancelReason(facts.reason)) throw new NoticeFactMissing("reason_line");
  if (facts.reason === "payment_failed" && facts.timing !== "immediately") throw new NoticeFactMissing("ends_line");
  const separateBill = facts.timing === "immediately" ? (facts.separateBill ?? null) : null;
  return renderNotice(CANCEL_NOTICE_ENTRIES, {
    branches: {
      reason_line: facts.reason,
      ends_line: separateBill === null ? facts.timing : "immediately_separate_bill",
      site_line: facts.site,
      test_line: facts.test ? "test" : null,
    },
    sentences: {
      export_profile: facts.exportProfile,
      export_site: need(facts.exportSite, "export_site"),
    },
    values: {
      business_name: need(facts.businessName, "business_name"),
      tier_name: need(facts.tierName, "tier_name"),
      canceled_on: noticeDate(facts.canceledAt, facts.now, facts.timeZone),
      ...(separateBill === null ? {} : { amount: separateBill }),
      ...(facts.timing === "at_period_end" ? { plan_ends_on: noticeDate(facts.endsAt, facts.now, facts.timeZone) } : {}),
      // The provider's own end date, in the owner's zone: the day the webhook that records the end takes the site down.
      ...(facts.site === "takedown_scheduled" ? { site_off_on: noticeDate(facts.endsAt, facts.now, facts.timeZone) } : {}),
    },
    optional: new Set(["export_profile", "test_line"]),
  });
}

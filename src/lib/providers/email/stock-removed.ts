/**
 * INV-29 P3's customer notice, `stock_photo_removed`, version 1: a stock photo
 * came off a claimed customer's live site and nothing took its place. docs/03,
 * INV-8 amendment 2026-09-28 and INV-29 "Ruling 2026-09-28 (sprint jj), P3's
 * customer notice", pinned at e3d648dd...ac51ef.
 *
 * THE TEXT IS THE RULING'S BLOCK. `STOCK_PHOTO_REMOVED_V1` holds the approved
 * entries in their order as `key = value` lines, branch lines included.
 * `stock-removed.test.ts` finds the block in docs/03 by its marker, asserts
 * the two byte-equal and the SHA-256 equal to the pin. A change to any word
 * here is a new version, a new block and a new pin in docs/03 first.
 *
 * THE BRANCHES. `position_line.home_after_faq` for the five `*-home-faq`
 * positions; `reason_line.<code>` for the withdraw's recorded code;
 * `plan_line.unchanged` only when `plan` is true, and otherwise body.9 is left
 * out; `action_line.tell_us` for `rights_request` and `action_line.none` for
 * the other two. body.6 is fixed: the re-dress removes and never swaps (SR3).
 *
 * SR5. The composer throws, and nothing is built, on an unknown position or
 * reason code, on more than one withdrawn photo for one tenant, on any missing
 * fact (business name, withdraw time, site link, and the rest), and on a site
 * link that fails `isSiteLinkOnly`. Nothing from the photo record reaches the
 * text: the input names four photo fields, the builder copies those four by
 * name, and only the position and reason choose a line.
 *
 * THE GATE. `STOCK_REMOVED_NOTICE_APPROVED` is false until a commit where SR1
 * to SR7 hold, each by test. While false every send refuses with
 * `notice_unapproved` (`./validate.ts`), in the fake and over SMTP alike.
 * Building is allowed, so the platform can compose, test, and list an unsent
 * notice under SR6.
 */

import { EMAIL_FOOTER, isSiteLinkOnly } from "@/app/_lib/photos/copy";
import { noticeDate } from "@/app/_lib/sites/rebuilt-notice";
import {
  isSingleAddress,
  isStockRemovedPositionId,
  isStockWithdrawReason,
  STOCK_REMOVED_POSITION_LINES,
  watchedReplyToOf,
  WATCHED_REPLY_TO_ENV,
  type EmailMessage,
  type StockRemovedPositionId,
  type StockWithdrawReason,
} from "./templates";

export const STOCK_PHOTO_REMOVED_VERSION = 1 as const;

/**
 * Compliance's approval to send, the `notice_unapproved` half of SR7. Flips
 * to true only in a commit where SR1 to SR7 hold, each by test (docs/03
 * INV-29, ruling 2026-09-28). SR5 is proven in `stock-removed.test.ts`; SR1
 * to SR4, SR6 and SR7 are the platform's, in `src/app/_lib/media/`. The
 * first real notice also needs a delivering sender and Brendan's journal line
 * that `NORTHLIGHT_REPLY_TO` is an inbox he reads.
 */
export const STOCK_REMOVED_NOTICE_APPROVED = false;

/** The approved block's entries, in order. `{...}` are filled from system facts or a branch line. */
export const STOCK_PHOTO_REMOVED_V1: readonly (readonly [key: string, value: string])[] = Object.freeze([
  ["subject", "We took a photo off your website"],
  ["body.1", "Hi,"],
  ["body.2", "We took a photo off {business_name}'s website on {withdrawn_on}."],
  ["body.3", "{position_line}"],
  ["body.4", "It was a stock photo we added, not one you sent us."],
  ["body.5", "{reason_line}"],
  ["body.6", "We did not put another photo in its place."],
  ["body.7", "Your site:"],
  ["body.8", "{site_url}"],
  ["body.9", "{plan_line}"],
  ["body.10", "{action_line}"],
  ["body.11", "If you have a question, reply to this email."],
  ["body.12", EMAIL_FOOTER],
  ["position_line.home_after_faq", "It was the wide photo near the bottom of your home page."],
  ["reason_line.broke_photo_rules", "We looked at it again, and it broke one of our rules for photos on customer sites."],
  ["reason_line.rights_request", "We got a request about the rights to it, so we took it down."],
  ["reason_line.source_removed", "The photo library we got it from took it down, so we did too."],
  ["plan_line.unchanged", "Your plan and your bill did not change."],
  ["action_line.none", "You don't need to do anything about this photo."],
  ["action_line.tell_us", "If anyone contacts you about this photo, reply to this email and tell us."],
] as const);

/** The block's lines, `key = value`, as the ruling writes them. For the pin test. */
export function stockPhotoRemovedBlockLines(): string[] {
  return STOCK_PHOTO_REMOVED_V1.map(([key, value]) => `${key} = ${value}`);
}

/** The facts one composition reads: the one withdrawn photo's position, code and time, and the tenant's own. */
export interface StockPhotoRemovedCopyFacts {
  /** `business_facts.displayName`, confirmed. */
  readonly businessName: string;
  /** The library row's `withdrawnAt`, ISO 8601 or a Date. */
  readonly withdrawnAt: string | Date;
  /** The placed image's `positionId`. */
  readonly positionId: string;
  /** The withdraw's recorded code (SR1). */
  readonly reason: string;
  /** The INV-14 B5 site link; must pass `isSiteLinkOnly`. */
  readonly siteUrl: string;
  /** True only for a stored subscription `active`, `paused` or `past_due` (SR4). */
  readonly plan: boolean;
}

export interface StockPhotoRemovedCopy {
  readonly subject: string;
  readonly text: string;
}

const NAME = "The stock_photo_removed notice";

function missing(what: string): never {
  throw new Error(`${NAME} is missing ${what}.`);
}

/** A fact that fills one line: present, one line, no braces a later fill could read as a slot. */
function oneLine(what: string, value: unknown): string {
  if (typeof value !== "string") missing(what);
  const trimmed = value.trim();
  if (trimmed.length === 0) missing(what);
  if (/[\r\n{}]/.test(trimmed)) throw new Error(`${NAME}'s ${what} is not one plain line.`);
  return trimmed;
}

function timestamp(value: unknown): Date {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new Error(`${NAME}'s withdraw time is not a timestamp.`);
    return new Date(value.getTime());
  }
  const raw = oneLine("the withdraw time", value);
  const at = new Date(raw);
  if (Number.isNaN(at.getTime())) throw new Error(`${NAME}'s withdraw time is not a timestamp.`);
  return at;
}

function entry(key: string): string {
  const found = STOCK_PHOTO_REMOVED_V1.find(([k]) => k === key);
  if (found === undefined) throw new Error(`${NAME} has no approved line ${key}.`);
  return found[1];
}

function positionOf(value: unknown): StockRemovedPositionId {
  if (!isStockRemovedPositionId(value)) throw new Error(`${NAME} has no approved line for that position.`);
  return value;
}

function reasonOf(value: unknown): StockWithdrawReason {
  if (!isStockWithdrawReason(value)) throw new Error(`${NAME} has no approved line for that reason code.`);
  return value;
}

function planOf(value: unknown): boolean {
  if (typeof value !== "boolean") missing("whether the tenant has a plan");
  return value;
}

/**
 * The approved text with its facts and branches filled. Throws on an unknown
 * position or code, any missing fact, and a link that is not a site link. The
 * error never quotes a value.
 */
export function stockPhotoRemovedCopy(facts: StockPhotoRemovedCopyFacts, now: Date = new Date()): StockPhotoRemovedCopy {
  const businessName = oneLine("the business name", facts.businessName);
  const siteUrl = oneLine("the site link", facts.siteUrl);
  if (!isSiteLinkOnly(siteUrl)) throw new Error(`${NAME} carries only the site link, never a sign-in, upload or photo link.`);
  const at = timestamp(facts.withdrawnAt);
  const position = positionOf(facts.positionId);
  const reason = reasonOf(facts.reason);
  const plan = planOf(facts.plan);

  const fill: Readonly<Record<string, string | null>> = {
    business_name: businessName,
    withdrawn_on: noticeDate(at, now),
    position_line: entry(`position_line.${STOCK_REMOVED_POSITION_LINES[position]}`),
    reason_line: entry(`reason_line.${reason}`),
    site_url: siteUrl,
    // body.9 is optional: absent, not an empty paragraph, when there is no plan.
    plan_line: plan ? entry("plan_line.unchanged") : null,
    action_line: entry(reason === "rights_request" ? "action_line.tell_us" : "action_line.none"),
  };

  const paragraphs: string[] = [];
  for (const [key, value] of STOCK_PHOTO_REMOVED_V1) {
    if (!key.startsWith("body.")) continue;
    let omit = false;
    const text = value.replace(/\{([a-z_]+)\}/g, (_, slot: string) => {
      if (!(slot in fill)) throw new Error(`${NAME} has no fact for {${slot}}.`);
      const v = fill[slot];
      if (v === null || v === undefined) {
        omit = true;
        return "";
      }
      return v;
    });
    if (omit) {
      // Only a line that is the optional slot alone may drop out.
      if (value !== "{plan_line}") throw new Error(`${NAME} cannot drop ${key}.`);
      continue;
    }
    paragraphs.push(text);
  }
  return { subject: entry("subject"), text: paragraphs.join("\n\n") };
}

// ------------------------------------------------------------ the builder

/** One withdrawn photo on the tenant's served version: the four fields the notice reads, nothing else from the record. */
export interface StockPhotoRemovedPhoto {
  /** Our library row id (a uuid). Never rendered, never the Pexels id. */
  readonly stockPhotoId: string;
  /** The placed image's position, from the served version's placement record. */
  readonly positionId: string;
  /** The withdraw's recorded code (SR1). */
  readonly reason: string;
  /** The library row's `withdrawnAt`, ISO 8601 or a Date. */
  readonly withdrawnAt: string | Date;
}

/** What the platform's notice seam hands the builder for one claimed tenant after its re-dress returned `promoted`. */
export interface StockPhotoRemovedInput {
  readonly tenantSlug: string;
  /** The stored account address (SR2). */
  readonly to: string;
  /** `business_facts.displayName`, confirmed. */
  readonly businessName: string;
  /** The INV-14 B5 site link. */
  readonly siteUrl: string;
  /** From the stored subscription status, true only for `active`, `paused` or `past_due` (SR4). */
  readonly plan: boolean;
  /** The withdrawn photos this tenant's served version carried in this send. Exactly one, or the builder throws. */
  readonly photos: readonly StockPhotoRemovedPhoto[];
}

export interface StockPhotoRemovedOptions {
  /** Where `NORTHLIGHT_REPLY_TO` is read. Defaults to `process.env`. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** For the date rule's current year. Defaults to now. */
  readonly now?: Date;
}

export type StockPhotoRemovedMessage = Extract<EmailMessage, { template: "stock_photo_removed" }>;

const SLUG = /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The `stock_photo_removed` message for the transactional provider, the one
 * builder the platform's notice seam calls. Reply-To is `NORTHLIGHT_REPLY_TO`,
 * read here, never the caller's choice. Throws (SR5) and builds nothing on
 * zero or more than one photo, an unknown position or code, a missing fact, a
 * missing reply-to, or a link that fails `isSiteLinkOnly`. Building does not
 * send: the send refuses while `STOCK_REMOVED_NOTICE_APPROVED` is false.
 */
export function buildStockPhotoRemovedEmail(input: StockPhotoRemovedInput, options: StockPhotoRemovedOptions = {}): StockPhotoRemovedMessage {
  const photos = input.photos as readonly StockPhotoRemovedPhoto[] | undefined;
  if (!Array.isArray(photos) || photos.length === 0) missing("the withdrawn photo");
  if (photos.length > 1) throw new Error(`${NAME} names one photo; this tenant has more than one withdrawn in this send.`);
  const photo = photos[0] as StockPhotoRemovedPhoto;

  const tenantSlug = oneLine("the tenant slug", input.tenantSlug);
  if (!SLUG.test(tenantSlug)) throw new Error(`${NAME}'s tenant slug is not a tenant slug.`);
  const stockPhotoId = oneLine("the library photo id", photo.stockPhotoId);
  if (!UUID.test(stockPhotoId)) throw new Error(`${NAME}'s library photo id is not a library row id.`);
  const to = oneLine("the account address", input.to);
  if (!isSingleAddress(to)) throw new Error(`${NAME}'s account address is not one plain address.`);
  const replyTo = watchedReplyToOf(options.env ?? process.env);
  if (replyTo === null) missing(`the reply-to (${WATCHED_REPLY_TO_ENV})`);

  const copy = stockPhotoRemovedCopy(
    {
      businessName: input.businessName,
      withdrawnAt: photo.withdrawnAt,
      positionId: photo.positionId,
      reason: photo.reason,
      siteUrl: input.siteUrl,
      plan: input.plan,
    },
    options.now ?? new Date(),
  );

  return {
    to,
    replyTo,
    template: "stock_photo_removed",
    data: {
      tenantSlug,
      stockPhotoId,
      positionId: positionOf(photo.positionId),
      reason: reasonOf(photo.reason),
      withdrawnAt: timestamp(photo.withdrawnAt),
      businessName: input.businessName.trim(),
      siteUrl: input.siteUrl.trim(),
      plan: input.plan,
      subject: copy.subject,
      text: copy.text,
    },
  };
}

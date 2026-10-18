import { EMAIL_FOOTER, isSiteLinkOnly } from "@/app/_lib/photos/copy";
import type { EmailMessage } from "@/lib/providers/email/templates";
import { DEFAULT_TIME_ZONE } from "@/lib/geo/us-states";

/**
 * The G1 notice, `site_rebuilt`: a claimed customer's live site was rebuilt by
 * an operator regenerate and the new version replaced the old one. ADR-0023
 * decision 5; docs/03 INV-28, condition G1 and the ruling 2026-09-27 on the
 * transactional notice wording, which approves version 1 verbatim and pins it
 * at 91a7c4a7...4373.
 *
 * THE TEXT IS THE RULING'S BLOCK. `SITE_REBUILT_V1` holds the approved block's
 * entries in its order, as `key = value` lines. `rebuilt-notice.test.ts`
 * renders them as lines, finds the block in docs/03 by its marker, asserts the
 * two byte-equal and the SHA-256 equal to the pin. A change to any word here
 * is a new version, a new block and a new pin in docs/03 first.
 *
 * THE FACTS. `{business_name}` from the confirmed `business_facts`
 * (`facts.displayName`), `{rebuilt_on}` from the promoted row's `created_at`,
 * `{site_url}` the INV-14 B5 site link, which must pass `isSiteLinkOnly`
 * (never a sign-in or `/u/` link). A missing or malformed fact throws and
 * nothing is sent: the composer never guesses.
 *
 * DATES. "Sunday, September 27" in the business's own zone, from its state
 * (ADR-0033), Eastern when unknown, with the year only when it is not the
 * current year there. Never "soon", never UTC.
 *
 * The provider adds only the sender headers (`src/lib/providers/email`); the
 * subject and text ride in the payload verbatim.
 */

export const SITE_REBUILT_VERSION = 1 as const;

/**
 * Compliance's approval of the wording, the `notice_unapproved` half of the
 * ADR-0023 preflight. Flipped true in the commit where the four tests the
 * ruling names hold (docs/03 INV-28, "`G1_NOTICE_APPROVED` flips to true only
 * in a commit where all four hold"):
 *   (a) the entries below are byte-equal to the approved block and hash to
 *       the pin: `rebuilt-notice.test.ts`;
 *   (b) the candidate keeps the served theme id and `inputs.presentation`,
 *       and a claimed regenerate that cannot pin refuses before spending:
 *       `regenerate.test.ts`, "(b)";
 *   (c) the composer throws on any missing fact and on a link failing
 *       `isSiteLinkOnly`: `rebuilt-notice.test.ts`;
 *   (d) the notice sends only on `promoted`: `regenerate.test.ts`, "(d)".
 * It is the wording half only. The first real notice also needs a sender that
 * delivers and Brendan's written journal line that `NORTHLIGHT_REPLY_TO` is an
 * inbox he reads; the preflight's `no_email_sender` and `no_reply_to` hold the
 * code half of those.
 */
export const G1_NOTICE_APPROVED = true;

/** The approved block's entries, in order. `{...}` are filled from system facts. */
export const SITE_REBUILT_V1: readonly (readonly [key: string, value: string])[] = Object.freeze([
  ["subject", "We rebuilt your website"],
  ["body.1", "Hi,"],
  ["body.2", "We rebuilt {business_name}'s website on {rebuilt_on}. It passed our checks, and it has replaced the old version:"],
  ["body.3", "{site_url}"],
  ["body.4", "The colors and fonts are the same. Other parts may be different, like the wording and the photos."],
  ["body.5", "Your plan and your bill did not change. You don't need to do anything."],
  ["body.6", "If something looks wrong, reply to this email and tell us what you see."],
  ["body.7", EMAIL_FOOTER],
] as const);

/** The block's lines, `key = value`, as the ruling writes them. For the pin test. */
export function siteRebuiltBlockLines(): string[] {
  return SITE_REBUILT_V1.map(([key, value]) => `${key} = ${value}`);
}

/**
 * "Sunday, September 27" in the business's own zone (`ownerTimeZone`,
 * ADR-0033), Eastern when the caller has no facts; the year only when it is
 * not the current year there.
 */
export function noticeDate(at: Date, now: Date = new Date(), timeZone: string = DEFAULT_TIME_ZONE): string {
  if (!(at instanceof Date) || Number.isNaN(at.getTime())) throw new Error("A notice date needs a real timestamp.");
  const year = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric" }).format(d);
  const withYear = year(at) !== year(now);
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "long",
    month: "long",
    day: "numeric",
    ...(withYear ? { year: "numeric" as const } : {}),
  }).format(at);
}

export interface SiteRebuiltFacts {
  /** `business_facts.displayName`, confirmed. */
  readonly businessName: string;
  /** The promoted row's `created_at`, ISO 8601. */
  readonly rebuiltAt: string;
  /** The INV-14 B5 site link. */
  readonly siteUrl: string;
  /** The business's own zone (`ownerTimeZone(facts.region)`). Eastern when absent. */
  readonly timeZone?: string;
}

export interface NoticeCopy {
  readonly subject: string;
  readonly text: string;
}

/** A fact that fills one line: present, one line, no braces a later fill could read as a slot. */
function oneLine(name: string, value: unknown): string {
  if (typeof value !== "string") throw new Error(`The site_rebuilt notice is missing ${name}.`);
  const trimmed = value.trim();
  if (trimmed.length === 0) throw new Error(`The site_rebuilt notice is missing ${name}.`);
  if (/[\r\n{}]/.test(trimmed)) throw new Error(`The site_rebuilt notice's ${name} is not one plain line.`);
  return trimmed;
}

/** The approved text with its facts filled. Throws on any missing fact and on a link that is not a site link. */
export function siteRebuiltCopy(facts: SiteRebuiltFacts, now: Date = new Date()): NoticeCopy {
  const businessName = oneLine("the business name", facts.businessName);
  const siteUrl = oneLine("the site link", facts.siteUrl);
  if (!isSiteLinkOnly(siteUrl)) {
    throw new Error("The site_rebuilt notice carries only the site link, never a sign-in or upload link.");
  }
  const rawAt = oneLine("the rebuild time", facts.rebuiltAt);
  const at = new Date(rawAt);
  if (Number.isNaN(at.getTime())) throw new Error("The site_rebuilt notice's rebuild time is not a timestamp.");
  const fill: Readonly<Record<string, string>> = {
    business_name: businessName,
    rebuilt_on: noticeDate(at, now, facts.timeZone),
    site_url: siteUrl,
  };
  const filled = SITE_REBUILT_V1.map(([key, value]) => {
    const text = value.replace(/\{([a-z_]+)\}/g, (_, slot: string) => {
      const v = fill[slot];
      if (v === undefined) throw new Error(`The site_rebuilt notice has no fact for {${slot}}.`);
      return v;
    });
    return [key, text] as const;
  });
  const subject = filled.find(([key]) => key === "subject")?.[1];
  if (subject === undefined) throw new Error("The site_rebuilt notice has no subject.");
  const text = filled
    .filter(([key]) => key.startsWith("body."))
    .map(([, value]) => value)
    .join("\n\n");
  return { subject, text };
}

/** The `site_rebuilt` message for the transactional provider. Throws as `siteRebuiltCopy` does, and on a missing address. */
export function composeSiteRebuiltEmail(
  args: SiteRebuiltFacts & { readonly to: string; readonly replyTo: string },
  now: Date = new Date(),
): Extract<EmailMessage, { template: "site_rebuilt" }> {
  const to = oneLine("the account address", args.to);
  const replyTo = oneLine("the reply-to address", args.replyTo);
  const copy = siteRebuiltCopy(args, now);
  return {
    to,
    replyTo,
    template: "site_rebuilt",
    data: { businessName: args.businessName.trim(), siteUrl: args.siteUrl.trim(), subject: copy.subject, text: copy.text },
  };
}

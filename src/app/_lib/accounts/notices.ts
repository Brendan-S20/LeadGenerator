import type { Tier } from "@/lib/providers/billing";
import { DISCLOSURE_GBP, DOMAIN_IF_WE_REGISTER, EXPORT_PROFILE, EXPORT_SITE, EXPORT_SITE_NO_DOMAIN } from "@/lib/render/html";
import { disclosureFee } from "@/app/_lib/billing/copy";
import { isSiteLinkOnly } from "@/app/_lib/photos/copy";
import { DEFAULT_TIME_ZONE } from "@/lib/geo/us-states";
import { MAGIC_LINK_TTL_SECONDS } from "./magic-link";

/**
 * The customer's own transactional notices, as payload copy: `magic_link`,
 * `receipt` and `subscription_canceled`. The words are the compliance office's
 * approved blocks (docs/03-compliance.md, INV-28 "Ruling 2026-09-27, the
 * transactional notice wording", items 4, 5 and 6), exported here entry by
 * entry in the block's own order. `notices.test.ts` renders each list as
 * `key = value` lines, finds the block in docs/03 by its marker, asserts the
 * two byte-equal and asserts the SHA-256 equals the pin below. A text change
 * is a new version: a new block and pin in docs/03 first, then a new entry
 * list here. Never edit an entry in place.
 *
 * How a block composes (the ruling's own rules): `subject` is the subject;
 * `body.N` are the paragraphs in order, joined by one blank line. A body
 * value that is exactly `{slot}` is filled by one of that slot's branches
 * (`slot.branch = text`) when the block lists branches for it, otherwise by
 * a system fact or an imported constant. A slot named in `optional` drops
 * with its blank line when nothing applies. Any other `{placeholder}` is a
 * system fact. A missing fact throws and nothing sends. The provider adds
 * only the sender headers and the `[TEST] ` subject marker on a test-mode
 * billing notice.
 */

export type NoticeEntry = readonly [key: string, value: string];

export interface PinnedNotice {
  readonly template: "magic_link" | "receipt" | "subscription_canceled";
  readonly version: number;
  /** SHA-256, UTF-8, of the block's lines joined by one newline, no trailing newline. From docs/03's pins table. */
  readonly sha256: string;
  readonly entries: readonly NoticeEntry[];
  /** Slots dropped with their blank line when no branch or value applies. */
  readonly optional: readonly string[];
}

/**
 * INV-28 ruling 2026-09-27, item 4: approved as drafted. Version 1 stays here
 * as the record of what it approved (the ruling keeps it approved and true);
 * nothing composes from it now. The sign-in email sends version 2 below.
 */
export const MAGIC_LINK_NOTICE: PinnedNotice = {
  template: "magic_link",
  version: 1,
  sha256: "800901619e3f8b7b8acad89d4676c3337781d4cf4c3bcb7e6614f6588ae07bbd",
  entries: [
    ["subject", "Your CustomerReady sign-in link"],
    ["body.1", "Hi,"],
    ["body.2", "Tap this link to sign in to {business_name}'s CustomerReady account:"],
    ["body.3", "{link_url}"],
    ["body.4", "It expires in {ttl_minutes} minutes. If you didn't ask for this, ignore it. Nothing happens."],
    ["body.5", "CustomerReady, a product of The North."],
  ],
  optional: [],
};

/**
 * INV-28 ruling 2026-09-27 (sprint gg), "It works once" approved as
 * `magic_link` version 2: version 1 with "works once and " added to body.4,
 * and nothing else. Wired in the same change as the claim page's sent state,
 * whose middle sentence is `magicLinkWorksOnceLine`, cut from this block's
 * body.4, so the page and the email never disagree about it.
 */
export const MAGIC_LINK_NOTICE_V2: PinnedNotice = {
  template: "magic_link",
  version: 2,
  sha256: "6ba41739a6615e2d5ceef865130c48263eb5b8199a7dbec7a4ee252c066fbb44",
  entries: [
    ["subject", "Your CustomerReady sign-in link"],
    ["body.1", "Hi,"],
    ["body.2", "Tap this link to sign in to {business_name}'s CustomerReady account:"],
    ["body.3", "{link_url}"],
    ["body.4", "It works once and expires in {ttl_minutes} minutes. If you didn't ask for this, ignore it. Nothing happens."],
    ["body.5", "CustomerReady, a product of The North."],
  ],
  optional: [],
};

/** The `magic_link` version the sign-in email composes from. */
export const MAGIC_LINK_NOTICE_WIRED: PinnedNotice = MAGIC_LINK_NOTICE_V2;

/**
 * Item 5: approved with changes. Version 1 stays here as the record of what it
 * approved; nothing composes from it now. The receipt email sends version 2.
 */
export const RECEIPT_NOTICE_V1: PinnedNotice = {
  template: "receipt",
  version: 1,
  sha256: "ac4692039291530812de58ece5461416e1c679d378f141135821b68cd8be6b2d",
  entries: [
    ["subject", "Your CustomerReady receipt"],
    ["body.1", "Hi,"],
    ["body.2", "Thanks. Here's your receipt."],
    ["body.3", "{disclosure_fee}"],
    ["body.4", "{paid_line}"],
    ["body.5", "{next_charge_line}"],
    ["body.6", "{disclosure_gbp}"],
    ["body.7", "Cancel any time from your account page. No fee, no notice period."],
    ["body.8", "{account_url}"],
    ["body.9", "{domain_line}"],
    ["body.10", "Your site:"],
    ["body.11", "{site_url}"],
    ["body.12", "CustomerReady, a product of The North."],
    ["paid_line.live", "Paid {amount_paid} on {paid_on}."],
    ["paid_line.test", "Billed {paid_on} in test mode. No real card was charged."],
    ["next_charge_line.scheduled", "Next charge: {next_charge_on}."],
    ["domain_line.registered", "The domain is in your name. It stays that way whether you stay or not."],
    ["domain_line.brought", "The domain you brought stays where it is. We never hold it."],
    ["domain_line.none", "If we register a domain for you, it goes in your name, not ours."],
  ],
  optional: ["next_charge_line"],
};

/**
 * `receipt` version 2 (amendment 2026-12-09, approved by Brendan): version 1
 * with `domain_line.none` changed to "We do not offer domain registration
 * yet.", and nothing else. This is the version the receipt email composes.
 */
export const RECEIPT_NOTICE: PinnedNotice = {
  template: "receipt",
  version: 2,
  sha256: "73887c383774202fa359491a479898a99170e73ed604f6571310bbc67ba49750",
  entries: [
    ["subject", "Your CustomerReady receipt"],
    ["body.1", "Hi,"],
    ["body.2", "Thanks. Here's your receipt."],
    ["body.3", "{disclosure_fee}"],
    ["body.4", "{paid_line}"],
    ["body.5", "{next_charge_line}"],
    ["body.6", "{disclosure_gbp}"],
    ["body.7", "Cancel any time from your account page. No fee, no notice period."],
    ["body.8", "{account_url}"],
    ["body.9", "{domain_line}"],
    ["body.10", "Your site:"],
    ["body.11", "{site_url}"],
    ["body.12", "CustomerReady, a product of The North."],
    ["paid_line.live", "Paid {amount_paid} on {paid_on}."],
    ["paid_line.test", "Billed {paid_on} in test mode. No real card was charged."],
    ["next_charge_line.scheduled", "Next charge: {next_charge_on}."],
    ["domain_line.registered", "The domain is in your name. It stays that way whether you stay or not."],
    ["domain_line.brought", "The domain you brought stays where it is. We never hold it."],
    // The shared constant the checkout line and the offer surfaces read (INV-28 ruling, sprint gg, item 1); the pin test proves it byte-equal.
    ["domain_line.none", DOMAIN_IF_WE_REGISTER],
  ],
  optional: ["next_charge_line"],
};

/**
 * Item 6: the customer's own cancel. Sent only from `cancelAction`, never from
 * a billing webhook, and always with the watched reply-to.
 */
export const SUBSCRIPTION_CANCELED_NOTICE: PinnedNotice = {
  template: "subscription_canceled",
  version: 1,
  sha256: "9dc2bd93fc4e7513440d1e46f0357708b147812c0053b298416be14381c93862",
  entries: [
    ["subject", "Your CustomerReady plan is canceled"],
    ["body.1", "Hi,"],
    ["body.2", "You canceled {business_name}'s {tier_name} plan on {canceled_on}. No fee, no notice period."],
    ["body.3", "{ends_line}"],
    ["body.4", "{site_line}"],
    ["body.5", "{export_profile}"],
    ["body.6", "{export_site}"],
    ["body.7", "To get your export, reply to this email."],
    ["body.8", "{test_line}"],
    ["body.9", "CustomerReady, a product of The North."],
    ["ends_line.immediately", "Your plan has ended. You won't be charged again."],
    ["ends_line.at_period_end", "Your plan ends on {plan_ends_on}. You won't be charged after that."],
    ["site_line.takedown_scheduled", "Your site stays up until {site_off_on}."],
    ["site_line.up", "Your site is still up. If that changes, we'll email you first."],
    ["site_line.offline", "Your site is offline now."],
    ["test_line.test", "This is a test. No real card was ever charged."],
  ],
  optional: ["export_profile", "test_line"],
};

export const PINNED_NOTICES: readonly PinnedNotice[] = [MAGIC_LINK_NOTICE, MAGIC_LINK_NOTICE_V2, RECEIPT_NOTICE_V1, RECEIPT_NOTICE, SUBSCRIPTION_CANCELED_NOTICE];

/** The block as docs/03 prints it: `key = value` lines joined by one newline. */
export function noticeBlockText(notice: PinnedNotice): string {
  return notice.entries.map(([key, value]) => `${key} = ${value}`).join("\n");
}

export interface NoticeCopy {
  readonly subject: string;
  readonly text: string;
}

/** A notice that could not be composed. Nothing may be sent when this is thrown. Names the slot, never a value. */
export class NoticeCompositionError extends Error {
  constructor(
    readonly template: PinnedNotice["template"],
    readonly slot: string,
    reason: string,
  ) {
    super(`${template}: ${slot} ${reason}`);
    this.name = "NoticeCompositionError";
  }
}

export interface NoticeFill {
  /** System facts and imported constants, by placeholder name. */
  readonly facts: Readonly<Record<string, string | undefined>>;
  /** The branch chosen for each branch slot, by the named system fact; null drops an optional slot. */
  readonly branches?: Readonly<Record<string, string | null | undefined>>;
}

const SLOT_ONLY = /^\{([a-z_]+)\}$/;
const PLACEHOLDER = /\{([a-z_]+)\}/g;

/** Composes one pinned notice. Throws `NoticeCompositionError` on any missing fact, unknown branch or leftover placeholder. */
export function composeNotice(notice: PinnedNotice, fill: NoticeFill): NoticeCopy {
  const table = new Map(notice.entries);
  const fact = (name: string): string => {
    const value = fill.facts[name];
    if (typeof value !== "string" || value.trim() === "") throw new NoticeCompositionError(notice.template, name, "is missing");
    if (/[\r\n{}]/.test(value)) throw new NoticeCompositionError(notice.template, name, "is not one plain line");
    return value;
  };
  const filled = (text: string): string => text.replace(PLACEHOLDER, (_, name: string) => fact(name));

  const subject = filled(table.get("subject") ?? "");
  if (subject === "") throw new NoticeCompositionError(notice.template, "subject", "is missing");

  const paragraphs: string[] = [];
  for (const [key, value] of notice.entries) {
    if (!/^body\.\d+$/.test(key)) continue;
    const slot = SLOT_ONLY.exec(value)?.[1];
    if (!slot) {
      paragraphs.push(filled(value));
      continue;
    }
    const hasBranches = notice.entries.some(([k]) => k.startsWith(`${slot}.`));
    const optional = notice.optional.includes(slot);
    if (hasBranches) {
      const branch = fill.branches?.[slot];
      if (branch === null || branch === undefined) {
        if (optional) continue;
        throw new NoticeCompositionError(notice.template, slot, "has no branch chosen");
      }
      const text = table.get(`${slot}.${branch}`);
      if (text === undefined) throw new NoticeCompositionError(notice.template, slot, "has no such branch");
      paragraphs.push(filled(text));
      continue;
    }
    const inserted = fill.facts[slot];
    if ((inserted === undefined || inserted === "") && optional) continue;
    paragraphs.push(fact(slot));
  }
  return { subject, text: paragraphs.join("\n\n") };
}

// ------------------------------------------------------------------- facts

/**
 * "Sunday, September 27" in the business's own time zone, the year only when
 * it is not the current one there (growth's rule 9, accepted by the ruling).
 * The zone comes from the business's state (`ownerTimeZone`, ADR-0033);
 * Eastern when the caller has no facts. Never UTC, never "soon": an invalid
 * date throws.
 */
export function noticeDate(date: Date, now: Date = new Date(), timeZone: string = DEFAULT_TIME_ZONE): string {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) throw new RangeError("noticeDate needs a valid Date");
  const year = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric" }).format(d);
  const sameYear = year(date) === year(now);
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "long",
    month: "long",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(date);
}

/**
 * What this tenant's domain record says (INV-26 ruling 2026-09-27; receipt
 * `domain_line`). `registered` only when a domain registered through us names
 * the customer as registrant of record; `brought` for a domain the customer
 * attached himself, whose registrant we have not verified; `none` otherwise.
 */
export type TenantDomain = { readonly kind: "none" } | { readonly kind: "brought" } | { readonly kind: "registered" };

/** The site sentence of the export pair for a tenant surface: the domain word only for a registered domain. */
export function exportSiteSentence(domain: TenantDomain): string {
  return domain.kind === "registered" ? EXPORT_SITE : EXPORT_SITE_NO_DOMAIN;
}

/** The profile sentence on a tenant surface: only when we hold manager access to his Google Business Profile. */
export function exportProfileSentence(managerAccess: boolean): string | null {
  return managerAccess ? EXPORT_PROFILE : null;
}

/**
 * What the platform's record says about a canceled tenant's site. No takedown
 * of a canceled tenant exists in the code, so `up` is the only state any
 * caller can produce today; the other two are approved for when the platform
 * records them (INV-28 ruling item 3: none before a reviewed dated notice).
 */
export type CanceledSite =
  | { readonly kind: "up" }
  | { readonly kind: "takedown_scheduled"; readonly offOn: Date }
  | { readonly kind: "offline" };

/** The approved `site_line` text for a canceled tenant, for the account page (same branches as the notices). */
export function canceledSiteLine(site: CanceledSite, now: Date = new Date(), timeZone: string = DEFAULT_TIME_ZONE): string {
  const text = new Map(SUBSCRIPTION_CANCELED_NOTICE.entries).get(`site_line.${site.kind}`) as string;
  return site.kind === "takedown_scheduled" ? text.replace("{site_off_on}", noticeDate(site.offOn, now, timeZone)) : text;
}

function httpUrl(value: string, slot: string, template: PinnedNotice["template"]): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new NoticeCompositionError(template, slot, "is not a URL");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new NoticeCompositionError(template, slot, "is not an http or https URL");
  return value;
}

function siteLink(value: string, template: PinnedNotice["template"]): string {
  if (!isSiteLinkOnly(value)) throw new NoticeCompositionError(template, "site_url", "is not a site link");
  return value;
}

// ---------------------------------------------------------------- composers

/**
 * `{ttl_minutes}`: the TTL over 60, as the email and the claim page both say
 * it. A TTL that is not a whole number of minutes throws rather than rounding.
 */
export function magicLinkTtlMinutes(ttlSeconds: number = MAGIC_LINK_TTL_SECONDS): string {
  if (!Number.isInteger(ttlSeconds / 60) || ttlSeconds <= 0) {
    throw new NoticeCompositionError("magic_link", "ttl_minutes", "is not a whole number of minutes");
  }
  return String(ttlSeconds / 60);
}

/**
 * The claim page's middle sentence, "It works once and expires in
 * {ttl_minutes} minutes.", cut from the wired block's body.4 and filled
 * through the same helper, never typed (INV-28 ruling, sprint gg, item 4).
 */
export function magicLinkWorksOnceLine(ttlSeconds: number = MAGIC_LINK_TTL_SECONDS): string {
  const body4 = new Map(MAGIC_LINK_NOTICE_WIRED.entries).get("body.4") ?? "";
  const end = body4.indexOf(" minutes.") + " minutes.".length;
  const sentence = body4.slice(0, end);
  if (!sentence.startsWith("It works once and expires in {ttl_minutes}")) {
    throw new NoticeCompositionError("magic_link", "ttl_minutes", "is not in the wired block's works-once sentence");
  }
  return sentence.replace("{ttl_minutes}", magicLinkTtlMinutes(ttlSeconds));
}

/** The sign-in email, `magic_link` version 2. */
export function composeMagicLinkEmail(args: {
  readonly businessName: string;
  readonly linkUrl: string;
  readonly ttlSeconds?: number;
}): NoticeCopy {
  const ttlMinutes = magicLinkTtlMinutes(args.ttlSeconds ?? MAGIC_LINK_TTL_SECONDS);
  return composeNotice(MAGIC_LINK_NOTICE_WIRED, {
    facts: {
      business_name: args.businessName,
      link_url: httpUrl(args.linkUrl, "link_url", "magic_link"),
      ttl_minutes: ttlMinutes,
    },
  });
}

export type ReceiptPayment =
  | { readonly mode: "test"; readonly paidAt: Date }
  | { readonly mode: "live"; readonly paidAt: Date; readonly amountPaidUsd: number };

export function composeReceiptEmail(args: {
  readonly tier: Tier;
  readonly payment: ReceiptPayment;
  /** The provider's next scheduled charge, or null when none is scheduled (a cancel at period end, a pause). */
  readonly nextChargeAt: Date | null;
  readonly accountUrl: string;
  readonly siteUrl: string;
  readonly domain: TenantDomain;
  readonly now?: Date;
  /** The business's own zone (`ownerTimeZone`). Eastern when absent. */
  readonly timeZone?: string;
}): NoticeCopy {
  const now = args.now ?? new Date();
  const zone = args.timeZone ?? DEFAULT_TIME_ZONE;
  const { payment } = args;
  if (payment.mode === "live" && !(Number.isFinite(payment.amountPaidUsd) && payment.amountPaidUsd >= 0)) {
    throw new NoticeCompositionError("receipt", "amount_paid", "is not an amount");
  }
  return composeNotice(RECEIPT_NOTICE, {
    facts: {
      disclosure_fee: disclosureFee(args.tier),
      disclosure_gbp: DISCLOSURE_GBP,
      paid_on: noticeDate(payment.paidAt, now, zone),
      ...(payment.mode === "live" ? { amount_paid: `$${payment.amountPaidUsd.toFixed(2)}` } : {}),
      ...(args.nextChargeAt ? { next_charge_on: noticeDate(args.nextChargeAt, now, zone) } : {}),
      account_url: httpUrl(args.accountUrl, "account_url", "receipt"),
      site_url: siteLink(args.siteUrl, "receipt"),
    },
    branches: {
      paid_line: payment.mode,
      next_charge_line: args.nextChargeAt ? "scheduled" : null,
      domain_line: args.domain.kind,
    },
  });
}

export type CancelEnds = { readonly timing: "immediately" } | { readonly timing: "at_period_end"; readonly endsAt: Date };

export function composeSubscriptionCanceledEmail(args: {
  readonly businessName: string;
  readonly tierName: string;
  readonly canceledAt: Date;
  readonly ends: CancelEnds;
  readonly site: CanceledSite;
  readonly profileManagerAccess: boolean;
  readonly domain: TenantDomain;
  readonly test: boolean;
  readonly now?: Date;
  /** The business's own zone (`ownerTimeZone`). Eastern when absent. */
  readonly timeZone?: string;
}): NoticeCopy {
  const now = args.now ?? new Date();
  const zone = args.timeZone ?? DEFAULT_TIME_ZONE;
  const profile = exportProfileSentence(args.profileManagerAccess);
  return composeNotice(SUBSCRIPTION_CANCELED_NOTICE, {
    facts: {
      business_name: args.businessName,
      tier_name: args.tierName,
      canceled_on: noticeDate(args.canceledAt, now, zone),
      ...(args.ends.timing === "at_period_end" ? { plan_ends_on: noticeDate(args.ends.endsAt, now, zone) } : {}),
      ...(args.site.kind === "takedown_scheduled" ? { site_off_on: noticeDate(args.site.offOn, now, zone) } : {}),
      ...(profile ? { export_profile: profile } : {}),
      export_site: exportSiteSentence(args.domain),
    },
    branches: {
      ends_line: args.ends.timing,
      site_line: args.site.kind,
      test_line: args.test ? "test" : null,
    },
  });
}

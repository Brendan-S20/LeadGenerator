import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { itWithReference, referenceDoc, withReference } from "@/test/reference-docs";
import { EMAIL_FOOTER } from "@/app/_lib/photos/copy";
import { MAGIC_LINK_NOTICE, MAGIC_LINK_NOTICE_V2, MAGIC_LINK_NOTICE_WIRED } from "@/app/_lib/accounts/notices";
import { buildMagicLinkMessage } from "@/app/_lib/accounts/magic-link-email";
import { MAGIC_LINK_TTL_SECONDS } from "@/app/_lib/accounts/magic-link";
import {
  CANCEL_NOTICE_ENTRIES,
  CANCEL_NOTICE_APPROVED,
  composeCancelNotice,
  composePauseNotice,
  noticeDate,
  NoticeFactMissing,
  PAUSE_NOTICE_APPROVED,
  PAUSE_NOTICE_ENTRIES,
  MAGIC_LINK_NOTICE_APPROVED,
  type CancelNoticeFacts,
  type NoticeEntry,
  type PauseNoticeFacts,
} from "./customer-write-copy";

/**
 * The operator lifecycle notices against their pins (docs/03 INV-28, ruling
 * 2026-09-27, items 2 and 3, "How the approved text is pinned"). The same W3
 * shape as the photo consent: the entries render as `key = value` lines, the
 * approved block is read from the ruling by its marker (which appears once),
 * the two are asserted byte-equal, and the hash is asserted against the pin
 * table. The flags `PAUSE_NOTICE_APPROVED` and `CANCEL_NOTICE_APPROVED` rest on
 * these tests; they are not skipped.
 */

const PINS = {
  /** Version 2, the one the sign-in email (and so the resend) composes from. Version 1 stays pinned in accounts/notices.test.ts as the record. */
  magic_link: "6ba41739a6615e2d5ceef865130c48263eb5b8199a7dbec7a4ee252c066fbb44",
  /** Version 2 (issue #251): body.4 says the public site is offline while paused. */
  subscription_paused_by_operator: "488168ec3304b615da9770ede7b8a25f09469e833ddd2a16932d12617831316e",
  subscription_canceled_by_operator: "b195395d43092b8e0f3ab0a30014b6e6515960d9330155035c57707cd606bf26",
} as const;

const sha = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");
const asBlock = (entries: readonly NoticeEntry[]) => entries.map(([key, value]) => `${key} = ${value}`).join("\n");

/** The pinned version per template: version 1 except the magic_link the resend sends and the pause notice (issue #251). */
const VERSIONS: Readonly<Record<keyof typeof PINS, number>> = {
  magic_link: 2,
  subscription_paused_by_operator: 2,
  subscription_canceled_by_operator: 3,
};

function approvedBlock(template: keyof typeof PINS): string {
  const doc = referenceDoc("docs/03-compliance.md");
  const marker = `**Approved verbatim as transactional notice \`${template}\`, version ${VERSIONS[template]}**`;
  const start = doc.indexOf(marker);
  expect(start, marker).toBeGreaterThan(0);
  expect(doc.indexOf(marker, start + 1), `${marker} appears once`).toBe(-1);
  const open = doc.indexOf("```text\n", start) + "```text\n".length;
  const close = doc.indexOf("\n```", open);
  return doc.slice(open, close);
}

/** The pin table row in docs/03, so a pin in this file cannot drift from the record either. */
function pinFromTable(template: keyof typeof PINS): string {
  const doc = referenceDoc("docs/03-compliance.md");
  const row = new RegExp(`\\| \`${template}\` \\| ${VERSIONS[template]} \\| \`([0-9a-f]{64})\` \\|`).exec(doc);
  expect(row, `${template} pin row`).not.toBeNull();
  return (row as RegExpExecArray)[1] as string;
}

describe("the pause notice is the approved block, byte for byte", () => {
  itWithReference("renders byte-equal to the ruling's block, read by its marker", () => {
    expect(asBlock(PAUSE_NOTICE_ENTRIES)).toBe(approvedBlock("subscription_paused_by_operator"));
  });

  it("hashes to the pin, and the pin is the one in the docs/03 table", () => {
    expect(sha(asBlock(PAUSE_NOTICE_ENTRIES))).toBe(PINS.subscription_paused_by_operator);
    withReference((e) => e(pinFromTable("subscription_paused_by_operator")).toBe(PINS.subscription_paused_by_operator));
  });

  it("the footer is EMAIL_FOOTER, and the flag stands on these proofs", () => {
    expect(PAUSE_NOTICE_ENTRIES.find(([k]) => k === "body.8")?.[1]).toBe(EMAIL_FOOTER);
    expect(PAUSE_NOTICE_APPROVED).toBe(true);
  });

  it("issue #251: version 2 no longer says the site stays up, and version 1 stays on the record", () => {
    const block = asBlock(PAUSE_NOTICE_ENTRIES);
    expect(block).not.toMatch(/stays up/);
    expect(PAUSE_NOTICE_ENTRIES.find(([k]) => k === "body.4")?.[1]).toBe(
      "Your public site is offline until your plan turns back on. If your site changed while it was paused, it can go back up after you review it. Your private link to the site still works.",
    );
    const doc = referenceDoc("docs/03-compliance.md");
    withReference((e) => e(doc).toContain("| `subscription_paused_by_operator` | 1 | `24b9619e16d85646d51dd003b978a8c272af6b531f9d7a2087d7c8ffb3eae9a5` |"));
  });

  it("a one-character change breaks both the byte-equality and the pin (the test bites)", () => {
    const edited = PAUSE_NOTICE_ENTRIES.map(([k, v]): NoticeEntry => (k === "body.3" ? [k, v.replace("won't", "will not")] : [k, v]));
    withReference((e) => e(asBlock(edited)).not.toBe(approvedBlock("subscription_paused_by_operator")));
    expect(sha(asBlock(edited))).not.toBe(PINS.subscription_paused_by_operator);
  });
});

describe("the cancel notice is the approved block, byte for byte", () => {
  itWithReference("renders byte-equal to the ruling's block, read by its marker", () => {
    expect(asBlock(CANCEL_NOTICE_ENTRIES)).toBe(approvedBlock("subscription_canceled_by_operator"));
  });

  it("hashes to the pin, and the pin is the one in the docs/03 table", () => {
    expect(sha(asBlock(CANCEL_NOTICE_ENTRIES))).toBe(PINS.subscription_canceled_by_operator);
    withReference((e) => e(pinFromTable("subscription_canceled_by_operator")).toBe(PINS.subscription_canceled_by_operator));
  });

  it("the footer is EMAIL_FOOTER, and the flag stands on these proofs", () => {
    expect(CANCEL_NOTICE_ENTRIES.find(([k]) => k === "body.9")?.[1]).toBe(EMAIL_FOOTER);
    expect(CANCEL_NOTICE_APPROVED).toBe(true);
  });

  it("a dropped entry breaks the pin (the test bites)", () => {
    const dropped = CANCEL_NOTICE_ENTRIES.filter(([k]) => k !== "site_line.offline");
    expect(sha(asBlock(dropped))).not.toBe(PINS.subscription_canceled_by_operator);
  });
});

describe("the resend's magic_link is the approved block too: version 2, the wired one", () => {
  const savedSecret = process.env.ACCOUNT_MAGIC_LINK_SECRET;
  afterEach(() => {
    if (savedSecret === undefined) delete process.env.ACCOUNT_MAGIC_LINK_SECRET;
    else process.env.ACCOUNT_MAGIC_LINK_SECRET = savedSecret;
  });

  it("the wired notice is version 2, byte-equal to the ruling's version 2 block, hashing to its pin and the docs/03 table row", () => {
    expect(MAGIC_LINK_NOTICE_WIRED).toBe(MAGIC_LINK_NOTICE_V2);
    expect(MAGIC_LINK_NOTICE_WIRED.version).toBe(2);
    withReference((e) => e(asBlock(MAGIC_LINK_NOTICE_WIRED.entries)).toBe(approvedBlock("magic_link")));
    expect(sha(asBlock(MAGIC_LINK_NOTICE_WIRED.entries))).toBe(PINS.magic_link);
    expect(MAGIC_LINK_NOTICE_WIRED.sha256).toBe(PINS.magic_link);
    withReference((e) => e(pinFromTable("magic_link")).toBe(PINS.magic_link));
    expect(MAGIC_LINK_NOTICE_APPROVED).toBe(true);
  });

  it("version 1 is the record, not what is sent: it is not the wired block", () => {
    withReference((e) => e(asBlock(MAGIC_LINK_NOTICE.entries)).not.toBe(approvedBlock("magic_link")));
    expect(MAGIC_LINK_NOTICE_WIRED).not.toBe(MAGIC_LINK_NOTICE);
  });

  it("the message the resend builds (buildMagicLinkMessage, its default) carries version 2's works-once line", async () => {
    process.env.ACCOUNT_MAGIC_LINK_SECRET = "m".repeat(40);
    const message = await buildMagicLinkMessage({
      email: "owner@example.test",
      slug: "vandenberg-roofing",
      businessName: "Vandenberg Roofing",
      origin: "https://app.example.test",
      now: NOW,
    });
    const body4 = new Map(MAGIC_LINK_NOTICE_V2.entries).get("body.4")!.replace("{ttl_minutes}", String(MAGIC_LINK_TTL_SECONDS / 60));
    expect(message.data.text).toContain(body4);
    expect(message.data.text).toContain("It works once and expires in");
    expect(message.data.subject).toBe(new Map(MAGIC_LINK_NOTICE_V2.entries).get("subject"));
  });
});

// A fixed clock: Sunday, September 27, 2026, 15:00 in Detroit.
const NOW = new Date("2026-09-27T19:00:00.000Z");

const pauseFacts = (over: Partial<PauseNoticeFacts> = {}): PauseNoticeFacts => ({
  businessName: "Vandenberg Roofing",
  tierName: "Growth",
  reason: "customer_request",
  pausedAt: NOW,
  resumesAt: null,
  test: false,
  now: NOW,
  ...over,
});

const cancelFacts = (over: Partial<CancelNoticeFacts> = {}): CancelNoticeFacts => ({
  businessName: "Vandenberg Roofing",
  tierName: "Growth",
  reason: "customer_request",
  timing: "immediately",
  canceledAt: NOW,
  endsAt: NOW,
  site: "up",
  exportSite: "The site and the writing are yours. Ask and we export them to you.",
  exportProfile: null,
  test: false,
  now: NOW,
  ...over,
});

describe("composing the pause notice", () => {
  it("fills the customer_request line and the until_resumed branch, with no test line", () => {
    const notice = composePauseNotice(pauseFacts());
    expect(notice.subject).toBe("Your CustomerReady plan is paused");
    expect(notice.text).toBe(
      [
        "Hi,",
        "We paused Vandenberg Roofing's Growth plan on Sunday, September 27, as you asked.",
        "You won't be charged for the time it's paused.",
        "Your public site is offline until your plan turns back on. If your site changed while it was paused, it can go back up after you review it. Your private link to the site still works.",
        "To turn your plan back on, reply to this email. Once it's back on, you're charged on your usual billing date again.",
        "If you have a question, or this looks wrong, reply to this email.",
        "CustomerReady, a product of The North.",
      ].join("\n\n"),
    );
  });

  it("billing_question, a resume date, and the test line on a test result", () => {
    const notice = composePauseNotice(
      pauseFacts({ reason: "billing_question", resumesAt: new Date("2026-10-15T16:00:00.000Z"), test: true }),
    );
    expect(notice.paragraphs[1]).toBe(
      "We paused Vandenberg Roofing's Growth plan on Sunday, September 27 while we look into a question about your bill.",
    );
    expect(notice.paragraphs[4]).toBe(
      "Your plan turns back on by itself on Thursday, October 15. After that, you're charged on your usual billing date again. To turn it back on sooner, reply to this email.",
    );
    expect(notice.paragraphs).toContain("This is a test. No real card was ever charged.");
    expect(notice.paragraphs.at(-1)).toBe(EMAIL_FOOTER);
  });

  it("throws on a missing business name, tier or date, and on a reason outside the closed list", () => {
    expect(() => composePauseNotice(pauseFacts({ businessName: null }))).toThrow(NoticeFactMissing);
    expect(() => composePauseNotice(pauseFacts({ tierName: "" }))).toThrow(NoticeFactMissing);
    expect(() => composePauseNotice(pauseFacts({ pausedAt: new Date("nope") }))).toThrow(NoticeFactMissing);
    expect(() => composePauseNotice(pauseFacts({ reason: "because I said so" as never }))).toThrow(NoticeFactMissing);
  });
});

describe("composing the cancel notice", () => {
  it("immediately, customer_request, site up, the no-domain export sentence alone", () => {
    const notice = composeCancelNotice(cancelFacts());
    expect(notice.subject).toBe("Your CustomerReady plan is canceled");
    expect(notice.text).toBe(
      [
        "Hi,",
        "We canceled Vandenberg Roofing's Growth plan on Sunday, September 27, as you asked.",
        "Your plan has ended. You won't be charged again.",
        "Your site is still up. If that changes, we'll email you first.",
        "The site and the writing are yours. Ask and we export them to you.",
        "To get your export, or if this looks wrong, reply to this email.",
        "CustomerReady, a product of The North.",
      ].join("\n\n"),
    );
  });

  it("at_period_end names the end date; payment_failed has its own line", () => {
    const later = composeCancelNotice(cancelFacts({ timing: "at_period_end", endsAt: new Date("2026-10-20T15:00:00.000Z") }));
    expect(later.paragraphs[2]).toBe("Your plan ends on Tuesday, October 20 and does not renew. If you have an unpaid bill, we still charge your card for it.");
    const failed = composeCancelNotice(cancelFacts({ reason: "payment_failed", test: true }));
    expect(failed.paragraphs[1]).toBe(
      "We canceled Vandenberg Roofing's Growth plan on Sunday, September 27 because the payments for it did not go through.",
    );
    expect(failed.paragraphs).toContain("This is a test. No real card was ever charged.");
  });

  it("the profile sentence renders only when given, before the site sentence, as its own paragraph", () => {
    const notice = composeCancelNotice(cancelFacts({ exportProfile: "PROFILE SENTENCE." }));
    const profile = notice.paragraphs.indexOf("PROFILE SENTENCE.");
    expect(profile).toBeGreaterThan(0);
    expect(notice.paragraphs[profile + 1]).toBe("The site and the writing are yours. Ask and we export them to you.");
  });

  it("throws with no export sentence, no business name, or payment_failed at period end", () => {
    expect(() => composeCancelNotice(cancelFacts({ exportSite: null }))).toThrow(NoticeFactMissing);
    expect(() => composeCancelNotice(cancelFacts({ businessName: null }))).toThrow(NoticeFactMissing);
    expect(() => composeCancelNotice(cancelFacts({ reason: "payment_failed", timing: "at_period_end" }))).toThrow(NoticeFactMissing);
  });
});

describe("notice dates", () => {
  it("read as a weekday and date in Detroit, the year only when it is not this year", () => {
    expect(noticeDate(new Date("2026-09-28T03:30:00.000Z"), NOW)).toBe("Sunday, September 27");
    expect(noticeDate(new Date("2027-01-04T17:00:00.000Z"), NOW)).toBe("Monday, January 4, 2027");
  });
});

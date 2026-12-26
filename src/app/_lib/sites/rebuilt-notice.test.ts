import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { itWithReference, referenceDoc, withReference } from "@/test/reference-docs";
import { EMAIL_FOOTER } from "@/app/_lib/photos/copy";
import {
  composeSiteRebuiltEmail,
  G1_NOTICE_APPROVED,
  noticeDate,
  SITE_REBUILT_V1,
  SITE_REBUILT_VERSION,
  siteRebuiltBlockLines,
  siteRebuiltCopy,
} from "./rebuilt-notice";

/**
 * The G1 notice's wording, pinned to the compliance ruling (docs/03 INV-28,
 * "Ruling 2026-09-27, the transactional notice wording"). Two of the four
 * conditions under which `G1_NOTICE_APPROVED` may be true are proven here:
 *   (a) the composer's entries are byte-equal to the approved block, read from
 *       docs/03 by its marker, and hash to the pin;
 *   (c) the composer throws on any missing fact and on a site link that fails
 *       `isSiteLinkOnly`.
 * (b) and (d) are in `regenerate.test.ts`.
 */

const PIN = "91a7c4a736138bb41723bde7e957720b16786fb6f2b286a423da924056fd4373";
const MARKER = "**Approved verbatim as transactional notice `site_rebuilt`, version 1**";
const sha = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");

/** The fenced block after the marker, its lines joined by one newline, no trailing newline (the ruling's pin rule). */
function approvedBlock(): string {
  const doc = referenceDoc("docs/03-compliance.md");
  const start = doc.indexOf(MARKER);
  expect(start, MARKER).toBeGreaterThan(0);
  expect(doc.indexOf(MARKER, start + 1), "the marker appears once").toBe(-1);
  const lines = doc.slice(start).split("\n");
  const open = lines.findIndex((l) => l.startsWith("```"));
  const close = lines.findIndex((l, i) => i > open && l.startsWith("```"));
  expect(open).toBeGreaterThan(0);
  expect(close).toBeGreaterThan(open);
  return lines.slice(open + 1, close).join("\n");
}

const FACTS = {
  businessName: "Vandenberg Roofing",
  rebuiltAt: "2026-09-27T16:05:00.000Z",
  siteUrl: "https://vandenberg-roofing.customerready.app/?k=v1.abc",
};
const NOW = new Date("2026-09-27T16:06:00.000Z");

describe("(a) the composer's text is the approved block, byte for byte, and hashes to the pin", () => {
  itWithReference("the ruling's block in docs/03 still hashes to the pin", () => {
    expect(sha(approvedBlock())).toBe(PIN);
  });

  it("the composer's entries, rendered as key = value lines, are byte-equal to the block", () => {
    withReference((e) => e(siteRebuiltBlockLines().join("\n")).toBe(approvedBlock()));
    expect(sha(siteRebuiltBlockLines().join("\n"))).toBe(PIN);
  });

  it("version 1, and body.7 is the shared footer constant", () => {
    expect(SITE_REBUILT_VERSION).toBe(1);
    expect(SITE_REBUILT_V1.find(([k]) => k === "body.7")?.[1]).toBe(EMAIL_FOOTER);
  });

  it("the filled notice: subject, and the body paragraphs joined by one blank line", () => {
    expect(siteRebuiltCopy(FACTS, NOW)).toEqual({
      subject: "We rebuilt your website",
      text: [
        "Hi,",
        "We rebuilt Vandenberg Roofing's website on Sunday, September 27. It passed our checks, and it has replaced the old version:",
        "https://vandenberg-roofing.customerready.app/?k=v1.abc",
        "The colors and fonts are the same. Other parts may be different, like the wording and the photos.",
        "Your plan and your bill did not change. You don't need to do anything.",
        "If something looks wrong, reply to this email and tell us what you see.",
        "CustomerReady, a product of The North.",
      ].join("\n\n"),
    });
  });

  it("the message carries the payload copy, the account address and the watched reply-to, nothing else", () => {
    const message = composeSiteRebuiltEmail({ ...FACTS, to: "owner@example.test", replyTo: "help@customerready.test" }, NOW);
    const copy = siteRebuiltCopy(FACTS, NOW);
    expect(message).toEqual({
      to: "owner@example.test",
      replyTo: "help@customerready.test",
      template: "site_rebuilt",
      data: { businessName: FACTS.businessName, siteUrl: FACTS.siteUrl, subject: copy.subject, text: copy.text },
    });
  });

  it("the wording's approval flag is set, and only this test file and regenerate.test.ts hold it up", () => {
    expect(G1_NOTICE_APPROVED).toBe(true);
  });
});

describe("dates: America/Detroit, the year only when it is not the current year", () => {
  it("a UTC morning is the previous day in Detroit", () => {
    expect(noticeDate(new Date("2026-09-27T03:30:00.000Z"), NOW)).toBe("Saturday, September 26");
  });

  it("the current year is left off; another year is written", () => {
    expect(noticeDate(new Date("2026-09-27T16:00:00.000Z"), NOW)).toBe("Sunday, September 27");
    expect(noticeDate(new Date("2025-12-31T18:00:00.000Z"), NOW)).toBe("Wednesday, December 31, 2025");
  });

  it("the current year is Detroit's: a UTC new year's morning is still last year there", () => {
    const now = new Date("2027-01-01T03:00:00.000Z");
    expect(noticeDate(new Date("2026-12-31T20:00:00.000Z"), now)).toBe("Thursday, December 31");
  });
});

describe("(c) a missing fact or a link that is not a site link throws, and nothing is composed", () => {
  const cases: [string, Partial<typeof FACTS>][] = [
    ["an empty business name", { businessName: "" }],
    ["a blank business name", { businessName: "   " }],
    ["a missing business name", { businessName: undefined as unknown as string }],
    ["a business name on two lines", { businessName: "Vandenberg\nRoofing" }],
    ["a business name carrying a slot", { businessName: "{site_url}" }],
    ["a missing rebuild time", { rebuiltAt: undefined as unknown as string }],
    ["an empty rebuild time", { rebuiltAt: "" }],
    ["a rebuild time that is not a time", { rebuiltAt: "yesterday" }],
    ["a missing site link", { siteUrl: undefined as unknown as string }],
    ["an empty site link", { siteUrl: "" }],
    ["an upload link", { siteUrl: "https://vandenberg-roofing.customerready.app/u/abc123" }],
    ["a sign-in link", { siteUrl: "https://customerready.app/account/verify?token=abc" }],
    ["a site link with another query", { siteUrl: "https://vandenberg-roofing.customerready.app/?k=a&next=/u/x" }],
    ["a site link with a fragment", { siteUrl: "https://vandenberg-roofing.customerready.app/#top" }],
    ["a site link with credentials", { siteUrl: "https://a:b@vandenberg-roofing.customerready.app/" }],
    ["not a link", { siteUrl: "vandenberg-roofing.customerready.app" }],
    ["a javascript link", { siteUrl: "javascript:alert(1)" }],
  ];
  for (const [name, patch] of cases) {
    it(`throws on ${name}`, () => {
      expect(() => siteRebuiltCopy({ ...FACTS, ...patch }, NOW)).toThrow();
      expect(() => composeSiteRebuiltEmail({ ...FACTS, ...patch, to: "owner@example.test", replyTo: "help@customerready.test" }, NOW)).toThrow();
    });
  }

  it("throws on a missing account address or reply-to", () => {
    expect(() => composeSiteRebuiltEmail({ ...FACTS, to: "", replyTo: "help@customerready.test" }, NOW)).toThrow();
    expect(() => composeSiteRebuiltEmail({ ...FACTS, to: "owner@example.test", replyTo: " " }, NOW)).toThrow();
  });

  it("a public URL with no token is a site link and composes", () => {
    expect(siteRebuiltCopy({ ...FACTS, siteUrl: "https://www.vandenbergroofing.com/" }, NOW).text).toContain("https://www.vandenbergroofing.com/");
  });
});

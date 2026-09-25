import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as copy from "./copy";
import { consentEvidence, parseConsentEvidence, renderedConsentText } from "./consent";

// INV-14 ruling 2026-09-25, condition U4: the grant records the rendered
// text and the version, and the template is pinned to its version, so an
// edit to the consent without a new version fails here.

/**
 * One entry per approved wording version: the SHA-256 of the template with
 * `{business_name}` unfilled. Adding a version is a deliberate act done only
 * with the compliance office's approval of the new text: add its line here
 * in the same commit that bumps PHOTO_CONSENT_WORDING_VERSION.
 */
const APPROVED_TEMPLATE_SHA256: Readonly<Record<number, string>> = {
  1: "271ca12df50e9b6578b6e9d5a03730ad3cf72ec456a06d7e4a635b9430c421c5",
};

const TEMPLATE = renderedConsentText("{business_name}");
const sha = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");

/** The approved text, read from the ruling itself: the quoted block after "Approved verbatim". */
function approvedFromRuling(): string {
  const doc = readFileSync(join(process.cwd(), "docs/03-compliance.md"), "utf8");
  const start = doc.indexOf("**Approved verbatim as `site_photos` wording version 1**");
  expect(start).toBeGreaterThan(0);
  const lines = doc.slice(start).split("\n");
  const quote: string[] = [];
  let inQuote = false;
  for (const line of lines) {
    if (line.startsWith(">")) {
      inQuote = true;
      quote.push(line.replace(/^>\s?/, ""));
    } else if (inQuote) {
      break;
    }
  }
  return quote
    .join("\n")
    .split(/\n\s*\n/)
    .map((para) => para.replace(/\s*\n\s*/g, " ").trim())
    .join("\n\n");
}

describe("U4: the consent template is pinned to its wording version", () => {
  it("the current version is 1, the approved version", () => {
    expect(copy.PHOTO_CONSENT_WORDING_VERSION).toBe(1);
  });

  it("the template is word for word the text the compliance office approved", () => {
    expect(TEMPLATE).toBe(approvedFromRuling());
  });

  it("the template's hash is the one pinned for the current version", () => {
    expect(sha(TEMPLATE)).toBe(APPROVED_TEMPLATE_SHA256[copy.PHOTO_CONSENT_WORDING_VERSION]);
  });

  it("the button and the small line are the approved ones", () => {
    expect(copy.AGREE_BUTTON).toBe("Agree and add photos");
    expect(copy.AGREE_SMALL_LINE).toBe("No photo leaves your phone until you pick it.");
  });

  it("a grant's evidence carries the rendered text with the name filled, and the version", () => {
    const evidence = parseConsentEvidence(consentEvidence("Alpha Roofing"));
    expect(evidence).toEqual({
      wordingVersion: 1,
      text: TEMPLATE.replace("{business_name}", "Alpha Roofing"),
      button: "Agree and add photos",
    });
  });

  it("the location line lives on the upload screen, never in the consent", () => {
    expect(TEMPLATE).not.toContain("location");
    expect(copy.LOCATION_SMALL_PRINT).toBe("We remove the location data from every photo before we keep it.");
  });
});

describe("the rest of section 9", () => {
  it("carries the 9.6 line the ruling changed, and the link days from the constant", () => {
    const dead = copy.deadLinkParagraphs().join(" ");
    expect(dead).toContain("Closing a link doesn't delete anything you already sent, and it's all still yours.");
    expect(dead).not.toContain("still with us");
    expect(dead).toContain("14 days at most");
  });

  it("the done state keeps the email sentence (the ruling: true by construction) and says a person reviews", () => {
    expect(copy.DONE_PROMISES_EMAIL).toBe(true);
    const done = copy.doneParagraphs().join(" ");
    expect(done).toContain("We'll email you when they're up.");
    expect(done).toContain("We look at every photo before it goes on your site");
  });

  it("U2 and U7 stay unmet until the link email ships, so real-owner minting is gated", () => {
    expect(copy.REAL_OWNER_LINK_CONDITIONS).toEqual({ u2WatchedReplyTo: false, u7RecommendedLinkEmail: false });
    expect(copy.realOwnerConditionsMet()).toBe(false);
  });

  it("no string uses an em dash, the word stock, or a time the owner will spend", () => {
    const strings: string[] = [];
    // The two emails take a link and a change count; they are called with real arguments below.
    const explicit = new Set(["linkEmail", "photosUpEmail"]);
    for (const [name, value] of Object.entries(copy)) {
      if (typeof value === "string") strings.push(value);
      else if (typeof value === "function" && !explicit.has(name)) {
        const out = (value as (...a: unknown[]) => unknown)("Alpha Roofing", 6);
        if (typeof out === "string") strings.push(out);
        else if (Array.isArray(out)) strings.push(...(out as string[]));
      } else if (value && typeof value === "object") strings.push(...Object.values(value).filter((v): v is string => typeof v === "string"));
    }
    const link = "https://app.example.test/u/abc";
    for (const email of [
      copy.linkEmail("Alpha Roofing", link),
      copy.photosUpEmail("Alpha Roofing", link, { added: 2, removed: 0 }),
      copy.photosUpEmail("Alpha Roofing", link, { added: 0, removed: 1 }),
      copy.photosUpEmail("Alpha Roofing", link, { added: 0, removed: 2 }),
    ]) {
      strings.push(email.subject, ...email.paragraphs);
    }
    strings.push(copy.askLine("medical_dental"), copy.askLine("trades_replacement"));
    const all = strings.join("\n");
    expect(all).not.toContain(String.fromCharCode(0x2014));
    expect(all.toLowerCase()).not.toContain("stock");
    // Spec 9 rule 3: no time the owner will spend ("about two minutes") until it is measured.
    expect(all).not.toMatch(/\b(about|under|in|takes?)\s+(two|2|three|3|a few|five|5)\s+minutes?\b/i);
  });
});

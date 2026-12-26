import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { itWithReference, referenceDoc, withReference } from "@/test/reference-docs";
import * as copy from "./copy";
import { readingGrade } from "@/lib/pipeline/qa";
import { consentEvidence, parseConsentEvidence, renderedConsentText } from "./consent";
import { composePhotosUpEmail } from "./email";

// INV-14 ruling 2026-09-25, condition U4: the grant records the rendered
// text and the version, and the template is pinned to its version, so an
// edit to the consent without a new version fails here. Ruling 2026-09-27
// (wording version 2), W2 and W3: both versions stay pinned, and both are
// read from the ruling's own blocks. W4 (a version 1 grant does not skip the
// consent) is proven through the handler in handler.test.ts.

/**
 * One entry per approved wording version: the SHA-256 of the template with
 * `{business_name}` unfilled. Adding a version is a deliberate act done only
 * with the compliance office's approval of the new text: add its line here
 * in the same commit that bumps PHOTO_CONSENT_WORDING_VERSION. An entry is
 * never edited or removed once added: it is the record of what a grant under
 * that version recorded (INV-14 ruling 2026-09-27, W2).
 */
const APPROVED_TEMPLATE_SHA256: Readonly<Record<number, string>> = {
  1: "271ca12df50e9b6578b6e9d5a03730ad3cf72ec456a06d7e4a635b9430c421c5",
  2: "ff699ea5ad2f177cbf8deb481d2099934fee7d4e2030963ddf45b10f1678a0d4",
};

const TEMPLATE = renderedConsentText("{business_name}");
const sha = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");

/**
 * The approved text of one wording version, read from the ruling itself: the
 * quoted block after the bold "Approved verbatim as `site_photos` wording
 * version N" marker (W3).
 */
function approvedFromRuling(version: number): string {
  const doc = referenceDoc("docs/03-compliance.md");
  const marker = `**Approved verbatim as \`site_photos\` wording version ${version}**`;
  const start = doc.indexOf(marker);
  expect(start, marker).toBeGreaterThan(0);
  expect(doc.indexOf(marker, start + 1), `${marker} appears once`).toBe(-1);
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
  it("the current version is 2, the version approved 2026-09-27", () => {
    expect(copy.PHOTO_CONSENT_WORDING_VERSION).toBe(2);
  });

  itWithReference("the template is word for word the version 2 text the compliance office approved", () => {
    expect(TEMPLATE).toBe(approvedFromRuling(2));
  });

  it("the template's hash is the one pinned for the current version", () => {
    expect(sha(TEMPLATE)).toBe(APPROVED_TEMPLATE_SHA256[copy.PHOTO_CONSENT_WORDING_VERSION]);
    expect(sha(TEMPLATE)).toBe("ff699ea5ad2f177cbf8deb481d2099934fee7d4e2030963ddf45b10f1678a0d4");
  });

  itWithReference("W3: the version 1 block in the ruling still hashes to the version 1 pin, so the record cannot drift", () => {
    const v1 = approvedFromRuling(1);
    expect(sha(v1)).toBe(APPROVED_TEMPLATE_SHA256[1]);
    expect(sha(approvedFromRuling(2))).toBe(APPROVED_TEMPLATE_SHA256[2]);
  });

  itWithReference("version 2 is version 1 with Northlight replaced by CustomerReady, once, and nothing else", () => {
    const v1 = approvedFromRuling(1);
    expect(v1.split("Northlight")).toHaveLength(2);
    expect(v1.replace("Northlight", "CustomerReady")).toBe(approvedFromRuling(2));
    expect(TEMPLATE).not.toContain("Northlight");
    expect(TEMPLATE.split("CustomerReady")).toHaveLength(2);
  });

  it("the button and the small line are the approved ones", () => {
    expect(copy.AGREE_BUTTON).toBe("Agree and add photos");
    expect(copy.AGREE_SMALL_LINE).toBe("No photo leaves your phone until you pick it.");
  });

  it("a grant's evidence carries the rendered text with the name filled, and the version", () => {
    const evidence = parseConsentEvidence(consentEvidence("Alpha Roofing"));
    expect(evidence).toEqual({
      wordingVersion: 2,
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

  it("U2 and U7 are met on the delivered link email (#66), G1 is met (#133), so real-owner minting is open", () => {
    expect(copy.REAL_OWNER_LINK_CONDITIONS).toEqual({ u2WatchedReplyTo: true, u7RecommendedLinkEmail: true, g1GalleryTakedownLedger: true });
    expect(copy.realOwnerConditionsMet()).toBe(true);
  });

  it("the gate is every condition: any one false shuts it, without touching the production constants", () => {
    const all = { u2WatchedReplyTo: true, u7RecommendedLinkEmail: true, g1GalleryTakedownLedger: true };
    expect(copy.realOwnerConditionsMet(all)).toBe(true);
    for (const key of Object.keys(all) as (keyof typeof all)[]) {
      expect(copy.realOwnerConditionsMet({ ...all, [key]: false }), key).toBe(false);
    }
    expect(copy.realOwnerConditionsMet({ u2WatchedReplyTo: false, u7RecommendedLinkEmail: false, g1GalleryTakedownLedger: false })).toBe(false);
    // The production constants are unchanged by the calls above.
    expect(copy.realOwnerConditionsMet()).toBe(true);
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
    const site = "https://alpha-roofing.customerready.app/?k=v1.test";
    for (const email of [
      copy.linkEmail("Alpha Roofing", link),
      copy.photosUpEmail("Alpha Roofing", site, { added: 2, removed: 0 }),
      copy.photosUpEmail("Alpha Roofing", site, { added: 0, removed: 1 }),
      copy.photosUpEmail("Alpha Roofing", site, { added: 0, removed: 2 }),
      copy.photosUpEmail("Alpha Roofing", site, { added: 1, removed: 1 }),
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

// B5, approved verbatim by the compliance office (docs/03-compliance.md, the
// INV-14 ruling's B5 bullet, commit 11b9414): one composer, three branches.
describe("B5: the photos email is growth's approved wording, word for word", () => {
  const SITE = "https://alpha-roofing.customerready.app/?k=v1.test";
  const SIGN_OFF = ["Brendan", "CustomerReady, a product of The North."];
  const TAKEDOWN = "If you want any photo taken down, now or later, reply to this email and tell us which one.";
  const email = (added: number, removed: number) => copy.photosUpEmail("Alpha Roofing", SITE, { added, removed });

  it("added only: the count up, the site link, the takedown line, the sign-off", () => {
    expect(email(1, 0)).toEqual({
      subject: "1 of your photos is up",
      paragraphs: ["Hi, 1 of your photos is up on Alpha Roofing's site now:", SITE, TAKEDOWN, ...SIGN_OFF],
    });
    expect(email(3, 0)).toEqual({
      subject: "3 of your photos are up",
      paragraphs: ["Hi, 3 of your photos are up on Alpha Roofing's site now:", SITE, TAKEDOWN, ...SIGN_OFF],
    });
  });

  it("removed only: the count off, the site link, the sign-off, and no takedown line", () => {
    expect(email(0, 1)).toEqual({
      subject: "1 photo is off your site",
      paragraphs: ["Hi, 1 of your photos is off Alpha Roofing's site now:", SITE, ...SIGN_OFF],
    });
    expect(email(0, 2)).toEqual({
      subject: "2 photos are off your site",
      paragraphs: ["Hi, 2 of your photos are off Alpha Roofing's site now:", SITE, ...SIGN_OFF],
    });
  });

  it("mixed: one email with both counts, and the takedown line because a photo went up", () => {
    expect(email(2, 1)).toEqual({
      subject: "Photos on your site: 2 up, 1 off",
      paragraphs: ["Hi, 2 of your photos are up on Alpha Roofing's site now, and 1 is off:", SITE, TAKEDOWN, ...SIGN_OFF],
    });
    expect(email(1, 3)).toEqual({
      subject: "Photos on your site: 1 up, 3 off",
      paragraphs: ["Hi, 1 of your photos is up on Alpha Roofing's site now, and 3 are off:", SITE, TAKEDOWN, ...SIGN_OFF],
    });
    expect(copy.PHOTOS_TAKEDOWN_LINE).toBe(TAKEDOWN);
  });

  it("the retired platform strings are gone, from the module and from every branch", () => {
    const source = readFileSync(join(process.cwd(), "src/app/_lib/photos/copy.ts"), "utf8");
    const composed = [email(1, 0), email(2, 0), email(0, 1), email(0, 2), email(1, 1), email(2, 3)]
      .map((e) => [e.subject, ...e.paragraphs].join("\n"))
      .join("\n");
    for (const retired of [
      "Your photos are on your site",
      "the photo you asked us to take down",
      "Want a photo taken down, now or later? Reply to this email, and it comes down.",
    ]) {
      expect(source).not.toContain(retired);
      expect(composed).not.toContain(retired);
    }
    expect(composed.toLowerCase()).not.toContain("asked us");
    expect("PHOTOS_UP_SUBJECT" in copy).toBe(false);
    expect("photosDownSubject" in copy).toBe(false);
  });

  it("(j) the half-pair ruling's two pair lines, verbatim, each after the link and followed by the takedown line; both are in docs/03 word for word", () => {
    const BEFORE =
      "One of the photos that came off was a before photo. We show before and after photos only in pairs, so its after photo came off too. We kept the after photo, and it can go back up later next to a new before photo of that job.";
    const AFTER =
      "One of the photos that came off was an after photo. We show before and after photos only in pairs, so its before photo came off too. We kept the before photo, and it can go back up later next to a new after photo of that job.";
    expect(copy.PAIR_PARTNER_LINES).toEqual({ before: BEFORE, after: AFTER });
    expect(copy.photosUpEmail("Alpha Roofing", SITE, { added: 0, removed: 2 }, "before")).toEqual({
      subject: "2 photos are off your site",
      paragraphs: ["Hi, 2 of your photos are off Alpha Roofing's site now:", SITE, BEFORE, TAKEDOWN, ...SIGN_OFF],
    });
    expect(copy.photosUpEmail("Alpha Roofing", SITE, { added: 2, removed: 2 }, "after")).toEqual({
      subject: "Photos on your site: 2 up, 2 off",
      paragraphs: ["Hi, 2 of your photos are up on Alpha Roofing's site now, and 2 are off:", SITE, AFTER, TAKEDOWN, ...SIGN_OFF],
    });
    // Blockquoted in docs/03 across lines: compared with the markers and line breaks folded.
    const doc = referenceDoc("docs/03-compliance.md");
    const ruling = doc.slice(doc.indexOf("**Ruling 2026-09-27, half a before/after pair withdrawn"));
    const folded = ruling.slice(0, ruling.indexOf("## INV-15")).replace(/\n\s*>\s?/g, " ").replace(/\s+/g, " ");
    withReference((e) => e(folded).toContain(BEFORE));
    withReference((e) => e(folded).toContain(AFTER));
    expect(`${BEFORE} ${AFTER}`.toLowerCase()).not.toContain("you asked");
  });

  it("(j) the composer refuses a pair line with fewer than 2 removed", () => {
    for (const [added, removed] of [
      [0, 1],
      [3, 1],
      [2, 0],
    ] as const) {
      expect(() => copy.photosUpEmail("Alpha Roofing", SITE, { added, removed }, "before"), `${added}/${removed}`).toThrow(/at least 2 photos removed/);
      expect(() => copy.photosUpEmail("Alpha Roofing", SITE, { added, removed }, "after"), `${added}/${removed}`).toThrow(/at least 2 photos removed/);
    }
    expect(() =>
      composePhotosUpEmail({ to: "o@alpha.test", replyTo: "p@northlight.test", businessName: "Alpha Roofing", siteUrl: SITE, added: 0, removed: 1, pairHalf: "after" }),
    ).toThrow(/at least 2 photos removed/);
  });

  it("no email claims nothing: a change of zero photos is refused", () => {
    expect(() => email(0, 0)).toThrow();
    expect(() => email(-1, 2)).toThrow();
  });

  it("condition 2: the link is only ever the site link; the composer cannot emit a /u/ upload link or a sign-in link", () => {
    expect(copy.isSiteLinkOnly(SITE)).toBe(true);
    expect(copy.isSiteLinkOnly("https://alpharoofing.com/")).toBe(true);
    for (const bad of [
      "https://customerready.app/u/AAAAAAAAAAAAAAAAAAAAAA",
      "https://customerready.app/control/u/AAAAAAAAAAAAAAAAAAAAAA",
      "https://alpha-roofing.customerready.app/u/AAAA?k=v1.test",
      "https://customerready.app/account/verify?token=abc",
      "https://alpha-roofing.customerready.app/?token=abc",
      "https://alpha-roofing.customerready.app/?k=v1.test&token=abc",
      "https://alpha-roofing.customerready.app/?k=a&k=b",
      "https://alpha-roofing.customerready.app/about?k=v1.test",
      "https://user:pass@alpha-roofing.customerready.app/",
      "javascript:alert(1)",
      "not a url",
    ]) {
      expect(copy.isSiteLinkOnly(bad), bad).toBe(false);
      expect(() => copy.photosUpEmail("Alpha Roofing", bad, { added: 1, removed: 0 }), bad).toThrow(/only the site link/);
      expect(
        () => composePhotosUpEmail({ to: "o@alpha.test", replyTo: "p@northlight.test", businessName: "Alpha Roofing", siteUrl: bad, added: 0, removed: 1 }),
        bad,
      ).toThrow(/only the site link/);
    }
    const sent = composePhotosUpEmail({ to: "o@alpha.test", replyTo: "p@northlight.test", businessName: "Alpha Roofing", siteUrl: SITE, added: 1, removed: 1 });
    expect(JSON.stringify(sent)).not.toMatch(/\/u\/|verify|token=/);
  });

  it("reads at grade 6 or under by the repo's own reading-grade function (growth's hand estimate was about 6)", () => {
    // The prose only: the link and the sign-off sit outside the count, as in
    // 9.7. Each paragraph is one sentence: the opening's colon ends at the
    // line break before the link, so it is closed with a period here rather
    // than run into the next paragraph (which would grade one 30-word
    // sentence that no reader sees). Measured 2026-09-25: added only 5.21,
    // removed only 3.65, mixed 5.51.
    const prose = (e: { paragraphs: readonly string[] }) =>
      e.paragraphs
        .filter((p) => p !== SITE && !SIGN_OFF.includes(p))
        .map((p) => (/[.!?]$/.test(p) ? p : `${p.replace(/:$/, "")}.`))
        .join(" ");
    const grades = [email(1, 0), email(3, 0), email(0, 1), email(0, 2), email(2, 1), email(1, 3)].map((e) => readingGrade(prose(e)));
    for (const g of grades) expect(g).toBeLessThanOrEqual(6);
    expect(Math.max(...grades)).toBeGreaterThan(3);
  });
});

import { describe, expect, it } from "vitest";
import { BusinessFacts, SitePage } from "@/lib/schemas/site";
import { PACKS, PACK_IDS, UNIVERSAL_BANNED_COPY, type PackId } from "@/lib/industry/packs";
import { bannedPhrasePattern, bannedPhrases, runQaGate } from "./qa";

/**
 * Banned phrases match as whole words or phrases: case-insensitive,
 * Unicode-aware, a space and a hyphen interchangeable inside a phrase, an
 * apostrophe matching its curly forms, a comma optional, and a closed list of
 * endings (s, es, d, ed, ly) on the last word. "cure" never matches "secure".
 */

const facts = BusinessFacts.parse({
  tenantId: "00000000-0000-0000-0000-000000000001",
  legalName: "Test Co",
  displayName: "Test Co",
  phone: "(313) 884-0142",
  serviceArea: ["Grosse Pointe"],
  services: [{ name: "Roof replacement" }],
});

function page(body: string, meta = "A plain description of the work we do for people in town, written to be long enough."): SitePage {
  return SitePage.parse({
    path: "/",
    title: "Test Co",
    metaDescription: meta,
    sections: [{ kind: "hero", heading: "Work in town", body }],
  });
}

const bannedFindings = (body: string, pack: PackId, meta?: string) =>
  runQaGate([page(body, meta)], facts, pack).findings.filter((f) => f.rule === "copy banned-phrase");

const EVERY_LIST: Array<[string, string]> = [
  ...UNIVERSAL_BANNED_COPY.map((p) => ["universal", p] as [string, string]),
  ...PACK_IDS.flatMap((id) => PACKS[id].bannedCopy.map((p) => [id, p] as [string, string])),
];

const titleCase = (s: string) => s.replace(/(^|[\s-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
const swapJoiner = (s: string) => (/-/.test(s) ? s.replace(/-/g, " ") : s.replace(/ /g, "-"));
const curly = (s: string) => s.replace(/'/g, "’");

/** What the gate caught before this change: a case-insensitive substring. */
const substring = (phrase: string, text: string) => text.toLowerCase().includes(phrase.toLowerCase());

describe("every phrase on every list still matches as written and in its variants", () => {
  it.each(EVERY_LIST)("%s: %s", (_, phrase) => {
    const re = bannedPhrasePattern(phrase);
    for (const text of [
      `Call us for ${phrase} today.`,
      `${titleCase(phrase)} is what we offer.`,
      `WE OFFER ${phrase.toUpperCase()}.`,
      `(${phrase})`,
      `${phrase}`,
      `Ask about ${swapJoiner(phrase)} here.`,
      `Ask about ${curly(phrase)} here.`,
      `Ask about ${phrase.replace(/,/g, "")} here.`,
      `Ask about ${phrase.replace(/-/g, "‑")} here.`,
    ]) {
      expect(re.test(text), `${phrase} in ${JSON.stringify(text)}`).toBe(true);
    }
  });

  it.each(PACK_IDS)("the gate blocks each phrase on the %s list, universal ones included", (id) => {
    for (const phrase of [...UNIVERSAL_BANNED_COPY, ...PACKS[id].bannedCopy]) {
      expect(bannedFindings(`People ask about ${phrase} a lot.`, id).length, phrase).toBeGreaterThanOrEqual(1);
    }
  });
});

describe("nothing the substring match caught correctly stops being caught", () => {
  // Every place a phrase can sit at a word edge, including the inflected
  // endings a substring match used to catch by accident of spelling.
  it.each(EVERY_LIST)("%s: %s", (_, phrase) => {
    const re = bannedPhrasePattern(phrase);
    const corpus = [
      `${phrase}.`,
      `"${phrase}"`,
      `${phrase}, and more`,
      `x ${phrase}s y`,
      `x ${phrase}ed y`,
      `x ${phrase}ly y`,
      `x ${phrase}d y`,
      `${phrase}\nNext line`,
      `Line\n${phrase}`,
    ];
    for (const text of corpus) {
      if (substring(phrase, text)) expect(re.test(text), `${phrase} in ${JSON.stringify(text)}`).toBe(true);
    }
  });
});

describe("a phrase inside a longer word is not the phrase", () => {
  it.each([
    ["cure", "We secure the ladder to the gutter."],
    ["cure", "Parts are hard to procure in winter."],
    ["cure", "A manicure and a pedicure."],
    ["cure", "The leak was obscure."],
    ["premier", "The film had its premiere downtown."],
    ["number one", "Call number oneida county."],
  ])("%s does not match %j", (phrase, text) => {
    expect(bannedPhrasePattern(phrase).test(text)).toBe(false);
  });

  it.each(EVERY_LIST)("%s: %s buried inside letters on either side", (_, phrase) => {
    const re = bannedPhrasePattern(phrase);
    expect(re.test(`se${phrase}`), `se${phrase}`).toBe(false);
    expect(re.test(`${phrase}xyz`), `${phrase}xyz`).toBe(false);
  });

  it("is Unicode-aware: a non-ASCII letter is a letter, not a word edge", () => {
    for (const text of ["écure", "curé", "ßcure", "cureñ", "сcure"]) {
      expect(bannedPhrasePattern("cure").test(text), text).toBe(false);
    }
    // And a non-ASCII case pair still matches case-insensitively.
    expect(bannedPhrasePattern("été").test("ÉTÉ prices")).toBe(true);
  });

  it("does not join a phrase across a line break between fields", () => {
    expect(bannedPhrasePattern("number one").test("Call the number\nOne call covers it")).toBe(false);
  });
});

describe("the gate, end to end on medical_dental", () => {
  it("passes secure, procure and manicure in a body and a meta description", () => {
    const body = "We secure your records. We procure parts from one lab. No manicure services.";
    const meta = "Dental care in town. We keep your records secure and procure crowns from one lab.";
    expect(bannedFindings(body, "medical_dental", meta)).toEqual([]);
  });

  it("blocks cure and its inflections", () => {
    for (const body of ["We cure gum disease.", "It cures pain.", "Cured in one visit."]) {
      expect(bannedFindings(body, "medical_dental").map((f) => f.detail), body).toEqual([
        '"cure" is banned. Replace it with a number, a name, or a date.',
      ]);
    }
  });

  it("gives one finding for a phrase the lists spell two ways", () => {
    expect(bannedPhrases().filter((p) => /top.notch/.test(p))).toHaveLength(1);
    expect(bannedFindings("Top notch and top-notch work.", "trades_emergency")).toHaveLength(1);
  });
});

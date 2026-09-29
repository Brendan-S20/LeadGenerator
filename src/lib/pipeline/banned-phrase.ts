/**
 * The banned-phrase matcher, shared by the QA gate (./qa.ts) and DISCOVER's
 * superlative refusal (src/lib/schemas/discover.ts), so a phrase the gate
 * refuses in generated copy is the same phrase DISCOVER refuses in a crawled
 * value, spelled the same ways. A leaf module with no imports, so the schemas
 * layer can use it without loading the gate.
 */

/** A letter or digit in any script. A phrase may not start or end inside one. */
const WORD_CHAR = "[\\p{L}\\p{N}]";
/**
 * Between two words of a phrase: any run of spaces or hyphens, typed or
 * typographic. Not a line break: the gate joins a section's fields with one,
 * and a heading ending "number" above an item starting "One" is not a phrase.
 */
const JOINER = "[\\t \\u00A0\\u202F\\-\\u2010-\\u2013]+";
/** An apostrophe, straight or curly. */
const APOSTROPHE = "['\\u2018\\u2019\\u02BC]";
/**
 * Endings a phrase's last word may carry and still be the phrase: "cures" is
 * "cure", and "premiere" is not "premier" because nothing else is allowed. A
 * last word ending in "le" also takes its "ly" adverb ("unbeatable",
 * "unbeatably"), which no appended ending can spell.
 */
const INFLECTION = "(?:s|es|d|ed|ly)?";

const patternCache = new Map<string, RegExp>();

/**
 * The matcher for one banned phrase: whole words, case-insensitive and
 * Unicode-aware, so "cure" never matches "secure" or "manicure". Inside the
 * phrase a space and a hyphen are the same joiner ("top notch", "top-notch",
 * "state of the art"), an apostrophe matches its curly forms, and a comma is
 * optional ("fast friendly service").
 */
export function bannedPhrasePattern(phrase: string): RegExp {
  const key = phrase.toLowerCase();
  const cached = patternCache.get(key);
  if (cached) return cached;
  const words = key.trim().split(/[\s\-]+/);
  const body = words
    .map((word, i) => {
      const escaped = word
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
        .replace(/['\u2018\u2019\u02BC]/g, APOSTROPHE)
        .replace(/,/g, ",?");
      return i === words.length - 1 ? escaped.replace(/le$/, "l(?:e|y)") : escaped;
    })
    .join(JOINER);
  const re = new RegExp(`(?<!${WORD_CHAR})${body}${INFLECTION}(?!${WORD_CHAR})`, "iu");
  patternCache.set(key, re);
  return re;
}

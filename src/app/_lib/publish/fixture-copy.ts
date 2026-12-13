import { createHash } from "node:crypto";
import { decodeEntities } from "@/lib/pipeline/qa-rendered";
import { factsDigest } from "@/app/_lib/sites/inputs";
import type { BusinessFacts } from "@/lib/schemas/site";
import generated from "./fixture-copy.generated.json";

/**
 * Issue #439, item 2: the publish gate refuses a tenant whose pages carry a
 * fixture's copy. reds-roofing went public with the vandenberg fixture's body
 * under another name (Est. 1998, $2,000,000 insurance, 9.99% APR, a named
 * crew): #114 swapped the name but kept the fixture's claims.
 *
 * A sentence is fixture-only when it is at least MIN_SENTENCE characters,
 * appears in some fixture's recorded pages (`src/lib/pipeline/__fixtures__/
 * <slug>/pages/*.json`), and is not one of the tenant's own facts. Business
 * names are masked on both sides, so a name swap does not hide a match. A fact
 * the tenant shares word for word with a fixture's facts is fixture data, not
 * the tenant's own, so it does not excuse anything.
 *
 * A fixture is skipped for the tenant that IS that fixture: the same slug, or
 * facts identical to the fixture's recorded facts (`factsDigest`). That keeps
 * the fixture replay's own demo and tests working; every other gate still
 * applies to them, and samples are refused earlier by slug (SG1).
 *
 * The fixtures are read at build time into `fixture-copy.generated.json`, as
 * hashes, so nothing reads the disk at request time. `fixture-copy.test.ts`
 * fails when the file is out of date; `npx tsx scripts/fixture-copy-corpus.ts`
 * rewrites it.
 *
 * Fail-safe: when the corpus is missing or the check throws, the result is
 * `fixture_copy_unchecked`, a blocker, never a pass.
 */

export const MIN_SENTENCE = 40;
export const FIXTURE_COPY_RULE = "fixture_copy";
export const FIXTURE_COPY_UNCHECKED_RULE = "fixture_copy_unchecked";

export interface FixtureCorpusEntry {
  /** `factsDigest` of the fixture's facts, or null when they are not `BusinessFacts`. */
  readonly factsSha256: string | null;
  /** Hashes of the normalized sentences in the fixture's pages. */
  readonly copy: readonly string[];
  /** Hashes of the normalized sentences in the fixture's facts. */
  readonly facts: readonly string[];
}

export interface FixtureCorpus {
  readonly version: 1;
  readonly fixtures: Readonly<Record<string, FixtureCorpusEntry>>;
}

export const FIXTURE_CORPUS = generated as FixtureCorpus;

const NAME_MASK = "{name}";

function clean(text: string): string {
  return text
    .replace(/[     ]/g, " ")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[\u2013\u2014]/g, "-");
}

/** One sentence, as compared: plain spaces and quotes, lower case, names masked, no end punctuation. */
export function normalizeSentence(sentence: string, names: readonly string[]): string {
  let s = clean(sentence).replace(/\s+/g, " ").trim().toLowerCase();
  const masks = names.map((n) => clean(n).replace(/\s+/g, " ").trim().toLowerCase()).filter((n) => n.length >= 3);
  for (const name of [...new Set(masks)].sort((a, b) => b.length - a.length)) s = s.split(name).join(NAME_MASK);
  return s.replace(/^["'\s]+|["'\s.!?:;,]+$/g, "");
}

/** The normalized sentences of a text, each at least MIN_SENTENCE long. Lines split first, then sentence ends. */
export function sentencesOf(text: string, names: readonly string[]): string[] {
  const out = new Set<string>();
  for (const line of clean(text).split(/\n+/)) {
    for (const part of line.split(/(?<=[.!?])\s+(?=["'$(]?[A-Z0-9])/)) {
      const s = normalizeSentence(part, names);
      if (s.length >= MIN_SENTENCE) out.add(s);
    }
  }
  return [...out];
}

export function sentenceHash(sentence: string): string {
  return createHash("sha256").update(sentence).digest("hex").slice(0, 16);
}

/** Every string inside a JSON value. */
export function stringsOf(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(stringsOf);
  if (value && typeof value === "object") return Object.values(value).flatMap(stringsOf);
  return [];
}

/** The visible text of a rendered page, two ways: tags as line breaks, and tags as spaces. */
export function pageTexts(html: string): string[] {
  const body = html.replace(/<(script|style|template)\b[\s\S]*?<\/\1\s*>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ");
  const decode = (s: string) => decodeEntities(s.replace(/&nbsp;?/gi, " "));
  return [decode(body.replace(/<[^>]*>/g, "\n")), decode(body.replace(/<[^>]*>/g, " "))];
}

export function namesOf(facts: Partial<Pick<BusinessFacts, "displayName" | "legalName">>): string[] {
  return [facts.displayName, facts.legalName].filter((n): n is string => typeof n === "string");
}

export type FixtureCopyResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly rule: typeof FIXTURE_COPY_RULE; readonly fixtures: readonly string[]; readonly sentences: number }
  | { readonly ok: false; readonly rule: typeof FIXTURE_COPY_UNCHECKED_RULE };

/**
 * Whether `pages` carry fixture-only sentences. Pure; never throws.
 * `fixtures` names the fixtures matched; `sentences` counts the tenant's
 * fixture-only sentences. Neither carries page text.
 */
export function fixtureCopyCheck(
  slug: string,
  pages: Readonly<Record<string, string>>,
  facts: BusinessFacts,
  corpus: FixtureCorpus = FIXTURE_CORPUS,
): FixtureCopyResult {
  try {
    const entries = Object.entries(corpus?.fixtures ?? {});
    if (corpus?.version !== 1 || entries.length === 0) return { ok: false, rule: FIXTURE_COPY_UNCHECKED_RULE };
    const names = namesOf(facts);
    let digest: string | null = null;
    try {
      digest = factsDigest(facts);
    } catch {
      digest = null;
    }

    const fixtureFacts = new Set(entries.flatMap(([, e]) => e.facts));
    const own = new Set(sentencesOf(stringsOf(facts).join("\n"), names).map(sentenceHash).filter((h) => !fixtureFacts.has(h)));

    const checked = entries.filter(([fixture, e]) => fixture !== slug && !(digest !== null && e.factsSha256 === digest));
    // The tenant that is a fixture owns that fixture's sentences, even where another fixture shares them.
    const mine = new Set(entries.filter(([f]) => !checked.some(([c]) => c === f)).flatMap(([, e]) => e.copy));
    const copy = new Map<string, string[]>();
    for (const [fixture, e] of checked) for (const h of e.copy) copy.set(h, [...(copy.get(h) ?? []), fixture]);

    const hits = new Set<string>();
    const matched = new Set<string>();
    for (const html of Object.values(pages)) {
      for (const text of pageTexts(html)) {
        for (const s of sentencesOf(text, names)) {
          const h = sentenceHash(s);
          const from = copy.get(h);
          if (!from || own.has(h) || mine.has(h)) continue;
          hits.add(h);
          for (const f of from) matched.add(f);
        }
      }
    }
    if (hits.size === 0) return { ok: true };
    return { ok: false, rule: FIXTURE_COPY_RULE, fixtures: [...matched].sort(), sentences: hits.size };
  } catch {
    return { ok: false, rule: FIXTURE_COPY_UNCHECKED_RULE };
  }
}

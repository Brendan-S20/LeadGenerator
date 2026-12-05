import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { factsDigest } from "@/app/_lib/sites/inputs";
import { BusinessFacts } from "@/lib/schemas/site";
import { namesOf, sentenceHash, sentencesOf, stringsOf, type FixtureCorpus, type FixtureCorpusEntry } from "./fixture-copy";

/** Issue #439: builds `fixture-copy.generated.json` from the fixtures on disk. Scripts and tests only. */

export const FIXTURES_ROOT = join(process.cwd(), "src/lib/pipeline/__fixtures__");

const hashes = (text: string, names: readonly string[]) => [...new Set(sentencesOf(text, names).map(sentenceHash))].sort();

export function buildFixtureCorpus(root: string = FIXTURES_ROOT): FixtureCorpus {
  const fixtures: Record<string, FixtureCorpusEntry> = {};
  for (const slug of readdirSync(root).sort()) {
    const dir = join(root, slug);
    const factsFile = join(dir, "facts.json");
    const pagesDir = join(dir, "pages");
    if (!existsSync(factsFile) || !existsSync(pagesDir)) continue;
    const raw = JSON.parse(readFileSync(factsFile, "utf8")) as Record<string, unknown>;
    const names = namesOf(raw as { displayName?: string; legalName?: string });
    const parsed = BusinessFacts.safeParse(raw);
    const pageText = readdirSync(pagesDir)
      .filter((f) => f.endsWith(".json"))
      .sort()
      .flatMap((f) => stringsOf(JSON.parse(readFileSync(join(pagesDir, f), "utf8"))))
      .join("\n");
    fixtures[slug] = {
      factsSha256: parsed.success ? factsDigest(parsed.data) : null,
      copy: hashes(pageText, names),
      facts: hashes(stringsOf(raw).join("\n"), names),
    };
  }
  return { version: 1, fixtures };
}

export function corpusJson(corpus: FixtureCorpus): string {
  return `${JSON.stringify(corpus, null, 1)}\n`;
}

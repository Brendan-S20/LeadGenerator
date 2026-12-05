import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildFixtureCorpus, corpusJson } from "@/app/_lib/publish/fixture-copy-corpus";

// Issue #439: rewrites the publish gate's fixture-copy corpus from src/lib/pipeline/__fixtures__.
const out = join(process.cwd(), "src/app/_lib/publish/fixture-copy.generated.json");
const corpus = buildFixtureCorpus();
writeFileSync(out, corpusJson(corpus));
console.log(`wrote ${out}: ${Object.keys(corpus.fixtures).length} fixtures`);

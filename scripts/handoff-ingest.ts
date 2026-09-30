/**
 * Ingests the responses a human produced for a handoff round.
 *
 *   npm run handoff:ingest <slug>
 *
 * This is a gate and it has no bypass. Every response is validated through the
 * same zod parse the live provider calls, in the same order the pipeline makes
 * the calls, and the completed round runs the full QA gate. An invalid response
 * is rejected by file name with the failing field paths. A round that fails the
 * gate is rejected with the blockers named. Either way nothing is recorded, and
 * there is no flag, no skip and no environment variable that changes it.
 *
 * When a round passes, it is written into the standard fixture layout, so
 * `fakeModelProvider` replays it and `npm run preview <slug>` renders the site.
 * See ADR-0009.
 */
import type { SitePage, SitePlan } from "../src/lib/schemas/site";
import { slugifyPath } from "../src/lib/providers/models/handoff";
import {
  describeModelFloor,
  promptDrift,
  recordFixture,
  updateManifest,
} from "../src/lib/providers/models/handoff-files";
import { fail, parseFlags, rel, resolveFromManifest, runCollected } from "./handoff-common";

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const slug = flags.positional[0];
  if (!slug) {
    console.error("usage: npm run handoff:ingest <slug>");
    process.exit(1);
  }

  const { target } = resolveFromManifest(slug);
  const outcome = await runCollected(target);

  const drift = promptDrift(outcome.calls, outcome.manifest);
  if (drift.length > 0) {
    console.error("Prompt drift. These answers were written against a prompt that no longer exists:");
    for (const d of drift) console.error(`  ${d.id}: emitted ${d.emitted}, now ${d.now}`);
    console.error("Nothing was recorded. Delete those response files and re-emit.");
    process.exit(1);
  }

  for (const file of outcome.unknownFiles) {
    console.log(`note            ${file} matches no prompt in this round and was ignored`);
  }

  console.log(`slug            ${target.slug}`);
  for (const call of outcome.answered) {
    console.log(`accepted        ${call.id}.response.json  stage ${call.stage}, valid`);
  }
  console.log(`answered        ${outcome.answered.length} of ${outcome.calls.length} calls seen so far`);

  updateManifest(target.dir, outcome.calls, outcome.pending.length === 0);

  if (outcome.pending.length > 0 || !outcome.result) {
    console.log(`pending         ${outcome.pending.length}`);
    for (const call of outcome.pending) console.log(`  ${call.id}  stage ${call.stage}, no response file yet`);
    console.log("");
    console.log("Next:");
    console.log(`  npm run handoff:emit ${target.slug}`);
    console.log("  That writes the prompts unlocked by what you just ingested.");
    return;
  }

  const result = outcome.result;
  const blockers = result.qa.findings.filter((f) => f.severity === "blocker");

  console.log(`pages           ${result.pages.length}`);
  console.log(`theme           ${result.plan.theme}, pack ${result.plan.pack}`);
  console.log(`home copy       ${result.qa.metrics.words} words, grade ${result.qa.metrics.readingGrade}`);
  console.log(`claims contract ${result.claimsContract ?? 1} (ADR-0026)`);
  console.log(`qa gate         ${blockers.length === 0 ? "PASS" : `FAIL, ${blockers.length} blockers`}`);
  for (const f of result.qa.findings) console.log(`  [${f.severity}] ${f.rule} at ${f.where}: ${f.detail}`);

  // The gate. A round the QA gate rejected is not recorded, here or anywhere
  // else, and there is no flag that changes that. ADR-0009.
  if (blockers.length > 0) {
    console.error("");
    console.error(`QA gate FAIL: ${blockers.length} blocker(s). Nothing was recorded.`);
    for (const f of blockers) {
      const call = outcome.calls.find((c) => c.id.endsWith(pageSlugOf(f.where)));
      const where = call ? `${call.id}.response.json` : f.where;
      console.error(`  ${where}: ${f.rule} at ${f.where}: ${f.detail}`);
    }
    console.error("");
    console.error("Re-answer the prompts those responses came from, in a fresh session, with a");
    console.error(`model ${describeModelFloor()}, then run the ingest again.`);
    process.exit(1);
  }

  const recorded = recordFixture({
    fixtureDir: target.fixtureDir,
    slug: target.slug,
    factsPath: target.factsPath,
    plan: result.plan as SitePlan & { pages: Array<{ path: string }> },
    pages: result.pages as Array<SitePage & { path: string }>,
    calls: outcome.calls,
    qa: { passed: true, blockers: 0 },
    claimsContract: result.claimsContract,
  });

  console.log(`cost            $0.0000, channel handoff (not a measured API cost)`);
  console.log("recorded");
  for (const file of recorded.files) console.log(`  ${rel(file)}`);

  console.log("");
  console.log("Next:");
  console.log(`  npm run preview ${target.slug}`);
}

/** QA findings name a page path. Turns that into the call id suffix, for the error line. */
function pageSlugOf(where: string): string {
  const path = where.split(/\s+/)[0] ?? where;
  return slugifyPath(path);
}

main().catch(fail);

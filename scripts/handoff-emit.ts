/**
 * Emits the next round of handoff prompts.
 *
 *   npm run handoff:emit <fixture-or-slug> [--as <slug>]
 *
 * Writes `out/handoff/<slug>/` with one prompt per model call the pipeline is
 * waiting on: the exact text the live provider would send, the stage, and the
 * JSON schema the reply must satisfy. Answer them, then run the ingest.
 *
 * The stages are sequential, so this is a loop rather than one shot. The plan
 * prompt comes first because every write prompt is built from the plan. See
 * ADR-0009.
 */
import { HandoffResponseError } from "../src/lib/providers/models/handoff";
import { describeModelFloor, emitRound, promptDrift } from "../src/lib/providers/models/handoff-files";
import {
  emitGuard,
  fail,
  parseFlags,
  rel,
  resolveFromManifest,
  resolveTarget,
  runCollected,
} from "./handoff-common";

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const arg = flags.positional[0];
  if (!arg) {
    console.error("usage: npm run handoff:emit <fixture-or-slug> [--as <slug>]");
    process.exit(1);
  }

  // A slug with a round already open keeps that round's facts, so the second
  // emit does not need the flags the first one was given.
  let target;
  try {
    target = flags.as ? resolveTarget(arg, flags.as) : resolveFromManifest(arg).target;
  } catch {
    target = resolveTarget(arg, flags.as);
  }

  const outcome = await runCollected(target);

  const drift = promptDrift(outcome.calls, outcome.manifest);
  if (drift.length > 0) {
    console.error("Prompt drift. These answered prompts are no longer the prompts that were emitted:");
    for (const d of drift) console.error(`  ${d.id}: emitted ${d.emitted}, now ${d.now}`);
    console.error("A fact, a prompt, or a schema changed under the round. Delete the affected");
    console.error(`response files in ${rel(target.dir)} and answer the reissued prompts.`);
    process.exit(1);
  }

  for (const file of outcome.unknownFiles) {
    console.log(`note            ${file} matches no prompt in this round and was ignored`);
  }

  console.log(`slug            ${target.slug}`);
  console.log(`facts           ${rel(target.factsPath)}`);
  console.log(`answered        ${outcome.answered.length} of ${outcome.calls.length} calls seen so far`);

  if (outcome.pending.length === 0) {
    console.log("pending         none");
    console.log("");
    console.log(`Every prompt is answered. Record the fixture: npm run handoff:ingest ${target.slug}`);
    return;
  }

  const emitted = emitRound({
    dir: target.dir,
    slug: target.slug,
    factsPath: target.factsPath,
    fixtureDir: target.fixtureDir,
    calls: outcome.calls,
    complete: false,
    // Nothing is created until every body in this round has been read for
    // Google Maps content markers. A prompt file is the thing a human pastes
    // into a Claude session, so the check has to precede the write rather than
    // follow it. INV-21, INV-22.
    guard: emitGuard(target.dir),
  });

  console.log(`round           ${emitted.manifest.round}`);
  console.log(`emitted         ${outcome.pending.length} prompt(s) into ${rel(target.dir)}/`);
  for (const call of outcome.pending) {
    const flag = call.schemaVerified ? "" : "  (schema unverified, see the prompt)";
    console.log(`  ${call.id}.prompt.md    stage ${call.stage}${flag}`);
  }

  const stages = new Set(outcome.pending.map((c) => c.stage));
  if (stages.has("plan")) {
    console.log("");
    console.log("This is the planning call. The write prompts depend on its answer, so this round");
    console.log("has one prompt and the next one has the rest.");
  }

  console.log("");
  console.log("Next:");
  console.log(`  1. Answer each prompt above in a fresh session, with a model`);
  console.log(`     ${describeModelFloor()}.`);
  console.log(`     Paste the prompt file into a Claude Code session, or run:`);
  console.log(`     bash ${rel(target.dir)}/answer.sh`);
  console.log(`  2. Save each reply as <call-id>.response.json in ${rel(target.dir)}/`);
  console.log(`  3. npm run handoff:ingest ${target.slug}`);
  console.log("     That validates through the pipeline's schemas and the QA gate. It records");
  console.log("     nothing if either one fails, and there is no override.");
}

main().catch((err) => {
  if (err instanceof HandoffResponseError) fail(err);
  fail(err);
});

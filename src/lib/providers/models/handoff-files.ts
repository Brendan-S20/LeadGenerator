import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { formatHits, scanText } from "../../compliance/maps-content-scan";

/** The unconditional backstop behind every write this module performs. */
function scanOrThrow(files: ReadonlyArray<{ name: string; body: string }>, where: string): void {
  const hits = files.flatMap((f) => scanText(f.body, f.name));
  if (hits.length > 0) {
    throw new Error(
      `${formatHits(hits)}\nRefused at ${where}: nothing was written and nothing was recorded. INV-21, INV-22.`,
    );
  }
}
import {
  HANDOFF_CHANNEL,
  parseResponseText,
  slugifyPath,
  type HandoffCall,
  type HandoffResponseInput,
  type HandoffStage,
} from "./handoff";
import type { JsonSchema } from "./json-schema";

/**
 * The on-disk shape of the handoff channel.
 *
 * `out/handoff/<slug>/` holds the round: one prompt per pending model call, the
 * manifest that remembers what was emitted, and the response files the human
 * drops back in. `out/` is gitignored, so nothing here is a repository artifact.
 * The only thing that survives a completed handoff is the recorded fixture under
 * `src/lib/pipeline/__fixtures__/<slug>/`, in the standard layout, which is what
 * `fakeModelProvider` replays and `npm run preview` renders.
 */

export interface ManifestCall {
  index: number;
  id: string;
  stage: HandoffStage;
  promptHash: string;
  promptFile: string;
  systemFile: string;
  userFile: string;
  schemaFile: string;
  responseFile: string;
  schemaVerified: boolean;
  dependsOnSubstitute: boolean;
  answered: boolean;
}

export interface HandoffManifest {
  slug: string;
  factsPath: string;
  fixtureDir: string;
  round: number;
  updatedAt: string;
  complete: boolean;
  calls: ManifestCall[];
}

export function handoffDir(root: string, slug: string): string {
  return join(root, "out/handoff", slug);
}

export function readManifest(dir: string): HandoffManifest | null {
  const file = join(dir, "manifest.json");
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, "utf8")) as HandoffManifest;
}

/**
 * Loads whatever the human has answered so far.
 *
 * Gaps are allowed: answering prompt three before prompt two is a normal way to
 * work, and the run simply reports two as still pending. A response file that
 * matches no known prompt is returned separately rather than ignored, because a
 * renamed file is otherwise a silent no-op that looks like the ingest lost work.
 */
export function readResponses(
  dir: string,
  manifest: HandoffManifest | null,
): { responses: HandoffResponseInput[]; unknownFiles: string[] } {
  if (!existsSync(dir)) return { responses: [], unknownFiles: [] };
  const known = new Map<string, ManifestCall>();
  for (const call of manifest?.calls ?? []) known.set(call.responseFile, call);

  const responses: HandoffResponseInput[] = [];
  const unknownFiles: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith(".response.json")) continue;
    const call = known.get(name);
    if (!call) {
      unknownFiles.push(name);
      continue;
    }
    const text = readFileSync(join(dir, name), "utf8");
    responses.push({ index: call.index, file: name, value: parseResponseText(text, name, call.id) });
  }
  return { responses, unknownFiles };
}

/**
 * The content guard every emit must pass before a single byte lands.
 *
 * It is handed the complete round, file name and body, and throws to refuse.
 * The whole round is offered in one call so a refusal is all-or-nothing: a
 * marker in the fifth prompt must not leave the first four on disk for someone
 * to paste into a session.
 *
 * The scanner now lives in the neutral compliance layer, so the write path also
 * scans unconditionally after the injected guard runs: the guard exists for
 * caller-facing refusal output with real paths, and the direct scan makes a
 * no-op guard a dead end rather than a bypass. See INV-21 and INV-22.
 */
export type EmitGuard = (files: ReadonlyArray<{ name: string; body: string }>) => void;

export interface EmitArgs {
  dir: string;
  slug: string;
  factsPath: string;
  fixtureDir: string;
  calls: HandoffCall[];
  complete: boolean;
  guard: EmitGuard;
}

/**
 * The model floor, in the words the person answering the prompt will read.
 *
 * The channel is expected to become the ordinary way previews get recorded, so
 * the prompt has to say what the pipeline assumes about who is answering it.
 * The write tier is the floor for every stage: it is the stage that produces the
 * customer-facing copy, and a smaller model answering a plan prompt produces a
 * plan the write stage then has to carry.
 *
 * This is stated, not verified. Nothing can check which model typed a JSON file.
 * What is verified is the output: the zod schemas and the QA gate, which the
 * ingest applies with no way around them.
 */
export function describeModelFloor(
  env: Record<string, string | undefined> = process.env,
): string {
  const configured = env.MODEL_WRITE;
  return configured
    ? `at least as capable as ${configured}, the configured MODEL_WRITE tier`
    : "at least as capable as the MODEL_WRITE tier (unset here: use the strongest model your session offers, never a small or fast one)";
}

export interface EmitResult {
  manifest: HandoffManifest;
  written: string[];
}

/**
 * Writes this round's prompts and rewrites the manifest with every call known so far.
 *
 * Every byte of the round is composed in memory first and offered to
 * `args.guard` as one set. Nothing is created until the guard returns, not even
 * the directory, so a refusal leaves the round exactly as it was. That ordering
 * is the point of the guard: the prompt files are the thing a human pastes into
 * a Claude session, so a check that runs after they exist has already lost.
 */
export function emitRound(args: EmitArgs): EmitResult {
  const previous = readManifest(args.dir);
  const written: string[] = [];

  const calls: ManifestCall[] = args.calls.map((call) => ({
    index: call.index,
    id: call.id,
    stage: call.stage,
    promptHash: call.promptHash,
    promptFile: `${call.id}.prompt.md`,
    systemFile: `${call.id}.system.txt`,
    userFile: `${call.id}.user.txt`,
    schemaFile: `${call.id}.schema.json`,
    responseFile: `${call.id}.response.json`,
    schemaVerified: call.schemaVerified,
    dependsOnSubstitute: call.dependsOnSubstitute,
    answered: call.answered,
  }));

  // One prompt per pending call, in two forms: a markdown file a person reads
  // and pastes, and the three exact strings the CLI needs, unwrapped, so the
  // system prompt goes to the session as a system prompt rather than as text
  // glued onto the front of the user turn.
  const pending = args.calls.filter((c) => !c.answered);
  const files: Array<{ name: string; body: string; mode?: number }> = [];
  for (const call of pending) {
    files.push(
      { name: `${call.id}.prompt.md`, body: renderPrompt(call, args.slug) },
      { name: `${call.id}.system.txt`, body: call.system },
      { name: `${call.id}.user.txt`, body: call.user },
      { name: `${call.id}.schema.json`, body: `${JSON.stringify(call.schema, null, 2)}\n` },
    );
  }

  if (pending.length > 0) {
    files.push({ name: "answer.sh", body: renderAnswerScript(pending, args.slug), mode: 0o755 });
  }

  const manifest: HandoffManifest = {
    slug: args.slug,
    factsPath: args.factsPath,
    fixtureDir: args.fixtureDir,
    round: (previous?.round ?? 0) + 1,
    updatedAt: new Date().toISOString(),
    complete: args.complete,
    calls,
  };
  files.push(
    { name: "manifest.json", body: `${JSON.stringify(manifest, null, 2)}\n` },
    { name: "README.md", body: renderReadme(args.slug) },
  );

  // The refusal point. Throwing here leaves the round untouched.
  args.guard(files.map(({ name, body }) => ({ name, body })));
  scanOrThrow(
    files.map(({ name, body }) => ({ name: join(args.dir, name), body })),
    "emit",
  );

  mkdirSync(args.dir, { recursive: true });
  for (const file of files) {
    writeFileSync(join(args.dir, file.name), file.body, {
      encoding: "utf8",
      ...(file.mode === undefined ? {} : { mode: file.mode }),
    });
    written.push(file.name);
  }

  return { manifest, written };
}

/**
 * Rewrites the manifest's answered flags without emitting anything.
 *
 * Ingest uses this. Emitting is a separate command on purpose: the human sees
 * what was accepted, then asks for the next round, rather than finding new
 * prompts appearing as a side effect of validation.
 */
export function updateManifest(dir: string, calls: HandoffCall[], complete: boolean): HandoffManifest {
  const manifest = readManifest(dir);
  if (!manifest) throw new Error(`No manifest in ${dir}. Run the emit first.`);
  const answered = new Map(calls.map((c) => [c.index, c.answered]));
  manifest.calls = manifest.calls.map((c) => ({ ...c, answered: answered.get(c.index) ?? c.answered }));
  manifest.complete = complete;
  manifest.updatedAt = new Date().toISOString();
  writeFileSync(join(dir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return manifest;
}

/** Longest run of backticks in the text, so an embedded prompt cannot break its own fence. */
function fenceFor(text: string): string {
  let longest = 0;
  for (const run of text.match(/`+/g) ?? []) longest = Math.max(longest, run.length);
  return "`".repeat(Math.max(3, longest + 1));
}

const RESPONSE_RULES = [
  "Reply with one JSON object and nothing else. No preamble, no explanation, no code fence.",
  "The object must satisfy the response schema below. Optional fields may be omitted.",
  "Do not invent facts. Everything you assert must come from the confirmed facts in the prompt.",
].join("\n");

export function renderPrompt(call: HandoffCall, slug: string): string {
  const sysFence = fenceFor(call.system);
  const userFence = fenceFor(call.user);
  const warning = call.schemaVerified
    ? ""
    : [
        "",
        "> Warning: the schema printed below could not be matched against the pipeline's own",
        "> validator for this stage. The validator is the authority. If ingest rejects a",
        "> response that matches this schema, the schema map in `handoff.ts` is stale.",
        "",
      ].join("\n");

  return [
    `# ${call.id}`,
    "",
    `Stage \`${call.stage}\` for \`${slug}\`, call ${call.index} of the run. Prompt hash \`${call.promptHash}\`.`,
    "",
    "## Before you answer",
    "",
    "- **Use a strong model.** The answer must come from a model",
    `  ${describeModelFloor()}.`,
    "  This copy goes on a real business's website under their name. A smaller or faster tier is",
    "  not a tradeoff to make here.",
    "- **Start a fresh session.** Answer this in a new context with no unrelated history. Anything",
    "  else in the conversation, another business, an earlier draft, a debugging thread, bleeds into",
    "  the generation and produces a page that quietly belongs to two businesses at once.",
    "- **One prompt, one session.** Do not answer several prompts in the same thread, for the same",
    "  reason.",
    "",
    "None of those can be checked by a machine. What is checked, with no way around it, is the",
    "output: the ingest validates every response through the pipeline's own schemas and runs the",
    "full QA gate, and records nothing at all if either one fails.",
    "",
    "## The call",
    "",
    "The two blocks below are the exact strings the live provider would send for this call.",
    "Three things differ, and none of them change what is being asked: the API path sends the",
    "response schema as a structured-output format (or an auto tool) rather than as text, it retries once with the schema issues",
    "when a reply fails, and a Claude Code session carries its own agent context. So this output is",
    "representative of pipeline output, not byte-identical to it. ADR-0009.",
    warning,
    "## How to answer",
    "",
    "1. Paste the two blocks below into a Claude Code session, or run `bash answer.sh` in this",
    "   directory to answer this round with the local `claude` CLI.",
    `2. Save the reply to \`${call.id}.response.json\`, in this directory. A fenced block is tolerated.`,
    `3. Run \`npm run handoff:ingest ${slug}\`. It validates through the same schema the API path uses.`,
    "",
    RESPONSE_RULES,
    "",
    "## System prompt",
    "",
    `${sysFence}text`,
    call.system,
    sysFence,
    "",
    "## User message",
    "",
    `${userFence}text`,
    call.user,
    userFence,
    "",
    "## Response schema",
    "",
    "```json",
    JSON.stringify(call.schema, null, 2),
    "```",
    "",
  ].join("\n");
}

/**
 * The CLI form of the round.
 *
 * `--system-prompt` replaces the session's own system prompt with ours, which is
 * the closest the CLI gets to the API path's system field. The schema and the
 * reply rules are appended to the user turn instead, because the API path sends
 * the schema as a structured-output format, which the CLI has no flag for.
 */
function renderAnswerScript(pending: HandoffCall[], slug: string): string {
  const lines = [
    "#!/usr/bin/env bash",
    "# Generated by npm run handoff:emit. Answers this round with the local claude CLI.",
    "# Read the responses before ingesting: this writes whatever the CLI prints.",
    `# Each call must be answered by a model ${describeModelFloor()},`,
    "# in a fresh context. The -p flag starts a new session per call, which is the point.",
    "set -euo pipefail",
    'cd "$(dirname "$0")"',
    "",
  ];
  for (const call of pending) {
    lines.push(`echo "answering ${call.id}"`);
    lines.push(
      `claude -p --system-prompt "$(cat ${call.id}.system.txt)" "$(cat ${call.id}.user.txt)`,
      "",
      RESPONSE_RULES,
      "",
      "RESPONSE SCHEMA",
      `$(cat ${call.id}.schema.json)" > ${call.id}.response.json`,
      "",
    );
  }
  lines.push(`echo "now run: npm run handoff:ingest ${slug}"`, "");
  return lines.join("\n");
}

function renderReadme(slug: string): string {
  return [
    `# Handoff round for ${slug}`,
    "",
    "Generated by `npm run handoff:emit`. This directory is gitignored.",
    "",
    "The pipeline's model stages are sequential: the write prompts are built from the plan the",
    "first prompt produces. So this works in rounds. Emit, answer, ingest, emit again. The ingest",
    "prints the next command every time, and the last one records the fixture.",
    "",
    "1. Answer every `*.prompt.md` in this directory. Paste it into a Claude Code session, or run",
    "   `bash answer.sh` to use the local `claude` CLI. Read the top of any prompt file first:",
    `   each answer needs a model ${describeModelFloor()}, in a fresh context.`,
    "2. Save each reply as `<call-id>.response.json`, next to its prompt.",
    `3. Run \`npm run handoff:ingest ${slug}\`.`,
    "",
    "The ingest is a gate, not a formatter. Every response goes through the same zod parse the API",
    "path uses, and the completed round goes through the full QA gate. An invalid response is",
    "rejected by file name with the failing field path. A round that fails the QA gate is rejected",
    "with the blockers named. Either way nothing is recorded, and there is no flag that changes",
    "that: a preview recorded here has passed exactly what an API-generated one passed.",
    "",
    "This channel records no cost and no latency. It cannot: there is no metered call to measure.",
    "The recorded fixture carries `channel: \"handoff\"` and $0.00 so nobody reads it as a",
    "measurement. See ADR-0009.",
    "",
  ].join("\n");
}

export interface RecordArgs {
  fixtureDir: string;
  slug: string;
  factsPath: string;
  plan: { pages: Array<{ path: string }> } & Record<string, unknown>;
  pages: Array<{ path: string } & Record<string, unknown>>;
  calls: HandoffCall[];
  /** The gate. Recording is refused when this did not pass, and there is no override. */
  qa: { passed: boolean; blockers: number };
  /**
   * ADR-0026: the claims contract the recorded copy was generated and gated
   * under. Written into handoff.json only when given, so a recording without
   * it is byte-identical to one made before contracts existed, and the replay
   * reader (`fixtureClaimsContract`) reads its absence as contract 1.
   */
  claimsContract?: 2;
}

export interface RecordResult {
  files: string[];
}

/**
 * Writes the completed round into the standard fixture layout.
 *
 * Two refusals, both deliberate and neither of them overridable:
 *
 * 1. **A failed QA gate records nothing.** The channel exists so previews can be
 *    recorded cheaply, and the moment a cheap channel is allowed to record a
 *    site the gate rejected, the gate means one thing on the API path and
 *    another here. A preview recorded through the handoff has cleared exactly
 *    what an API-generated one cleared. There is no flag for this, no
 *    environment variable, and adding one is a decision for Brendan. ADR-0009.
 * 2. **An existing recording is never overwritten.** A fixture costs a human
 *    session to produce. Re-recording is deleting the directory by hand, which
 *    is an act nobody performs by accident.
 */
export function recordFixture(args: RecordArgs): RecordResult {
  if (!args.qa.passed) {
    throw new Error(
      `QA gate failed with ${args.qa.blockers} blocker(s). Nothing was recorded. The handoff channel records only what the gate passes, the same as the API path, and there is no override.`,
    );
  }

  if (args.claimsContract !== undefined && args.claimsContract !== 2) {
    throw new Error(`claimsContract must be 2 or absent, got ${String(args.claimsContract)}. Nothing was recorded. ADR-0026.`);
  }

  const planFile = join(args.fixtureDir, "plan.json");
  if (existsSync(planFile)) {
    throw new Error(
      `${planFile} already exists and ingest never overwrites a recorded fixture. Ingest under a new slug, or delete that directory yourself if you mean to replace it.`,
    );
  }

  scanOrThrow(
    [
      { name: join(args.fixtureDir, "facts.json"), body: readFileSync(args.factsPath, "utf8") },
      { name: join(args.fixtureDir, "plan.json"), body: JSON.stringify(args.plan) },
      ...args.pages.map((page) => ({
        name: join(args.fixtureDir, "pages", `${slugifyPath(page.path)}.json`),
        body: JSON.stringify(page),
      })),
    ],
    "recordFixture",
  );

  mkdirSync(join(args.fixtureDir, "pages"), { recursive: true });
  const files: string[] = [];

  const factsTarget = join(args.fixtureDir, "facts.json");
  if (args.factsPath !== factsTarget) {
    copyFileSync(args.factsPath, factsTarget);
    files.push(factsTarget);
  }

  writeFileSync(planFile, `${JSON.stringify(args.plan, null, 2)}\n`, "utf8");
  files.push(planFile);

  for (const page of args.pages) {
    const file = join(args.fixtureDir, "pages", `${slugifyPath(page.path)}.json`);
    writeFileSync(file, `${JSON.stringify(page, null, 2)}\n`, "utf8");
    files.push(file);
  }

  const record = {
    channel: HANDOFF_CHANNEL,
    costUsd: 0,
    ms: 0,
    note: [
      "Recorded through the handoff channel: a human ran these prompts in a Claude subscription",
      "session, so there is no metered API call behind them. The cost and duration are zero",
      "because nothing was measured, not because generation is free. The Phase 1 live-run",
      "milestone still needs one real API run. The artifacts here are the parsed values, so",
      "schema defaults are filled in and key order is the schema's: the same normalization the",
      "API path applies before anything downstream sees it. The raw replies stay in the round",
      "directory under out/. See ADR-0009.",
    ].join(" "),
    slug: args.slug,
    recordedAt: new Date().toISOString(),
    factsSource: basename(args.factsPath),
    qaPassed: true,
    ...(args.claimsContract === 2 ? { claimsContract: 2 as const } : {}),
    modelExpectation: {
      floor: describeModelFloor(),
      freshContext: true,
      enforcedBy:
        "the pipeline's zod schemas and the QA gate, applied by the ingest with no override. The tier and the fresh context are stated to the human and cannot be verified from a JSON file.",
    },
    calls: args.calls.map((c) => ({
      index: c.index,
      id: c.id,
      stage: c.stage,
      promptHash: c.promptHash,
      responseFile: `${c.id}.response.json`,
    })),
  };
  const recordFile = join(args.fixtureDir, "handoff.json");
  writeFileSync(recordFile, `${JSON.stringify(record, null, 2)}\n`, "utf8");
  files.push(recordFile);

  return { files };
}

/**
 * Compares the prompts this run produced against the prompts that were emitted.
 *
 * The stand-in trick in the collector lets one round emit every write prompt,
 * which is only sound if a write prompt does not depend on the previous page's
 * text. This is the check that proves it per run rather than assuming it: once
 * the real predecessor values are in place, every answered prompt must hash to
 * what the human was shown.
 */
export function promptDrift(
  calls: HandoffCall[],
  manifest: HandoffManifest | null,
): Array<{ id: string; emitted: string; now: string }> {
  if (!manifest) return [];
  const byIndex = new Map(manifest.calls.map((c) => [c.index, c]));
  const drift: Array<{ id: string; emitted: string; now: string }> = [];
  for (const call of calls) {
    if (!call.answered) continue;
    const known = byIndex.get(call.index);
    if (!known) continue;
    if (known.promptHash !== call.promptHash) {
      drift.push({ id: call.id, emitted: known.promptHash, now: call.promptHash });
    }
  }
  return drift;
}

export type { JsonSchema };

/**
 * Shared wiring for the handoff channel CLIs.
 *
 * The pipeline consumes providers, so the provider layer must not import the
 * pipeline. This file is the seam: it owns the composition, the argument
 * resolution, and the single run that both emit and ingest need.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { BusinessFacts } from "../src/lib/schemas/site";
import { setProviders } from "../src/lib/providers";
import {
  HANDOFF_CHANNEL,
  HandoffPause,
  HandoffResponseError,
  answeredCalls,
  createHandoffCollector,
  pendingCalls,
  type HandoffCall,
} from "../src/lib/providers/models/handoff";
import {
  handoffDir,
  readManifest,
  readResponses,
  type EmitGuard,
  type HandoffManifest,
} from "../src/lib/providers/models/handoff-files";
import { generateSite, type GenerationResult } from "../src/lib/pipeline/run";
import { loadFixtureProof } from "../src/lib/pipeline/fixture-proof";
import { formatHits, scanText, type MapsContentHit } from "../src/lib/compliance/maps-content-scan";

export const ROOT = process.cwd();

/**
 * The claims contract every new handoff recording is written under (ADR-0026).
 * TODO(ADR-0026, integrations-engineer): `recordFixture` does not yet write it
 * into the fixture's handoff.json, so until it does, replay reads such a
 * fixture as contract 1 (`fixtureClaimsContract`): gated at the looser rule
 * its stricter copy passes, and rendered without the template cells.
 */
export const HANDOFF_CLAIMS_CONTRACT = 2 as const;
export const FIXTURES = join(ROOT, "src/lib/pipeline/__fixtures__");

export interface Target {
  slug: string;
  factsPath: string;
  fixtureDir: string;
  dir: string;
}

/**
 * `--as` is the only flag either command takes.
 *
 * There is deliberately no `--force`, no `--skip-qa` and no environment
 * variable that lets a response past the schemas or the gate. See ADR-0009.
 */
export interface Flags {
  positional: string[];
  as?: string;
}

export function parseFlags(argv: string[]): Flags {
  const positional: string[] = [];
  let as: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === undefined) continue;
    if (arg === "--as") {
      as = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--as=")) as = arg.slice("--as=".length);
    else if (arg.startsWith("--")) {
      throw new Error(`Unknown flag ${arg}. The handoff commands take --as <slug> and nothing else.`);
    } else positional.push(arg);
  }
  return { positional, ...(as ? { as } : {}) };
}

/** Accepts a fixture name, a directory holding facts.json, or a facts file. */
export function resolveTarget(arg: string, as?: string): Target {
  const candidates = [join(FIXTURES, arg), isAbsolute(arg) ? arg : resolve(ROOT, arg)];

  let factsPath: string | null = null;
  let sourceName = arg;
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    if (statSync(candidate).isDirectory() && existsSync(join(candidate, "facts.json"))) {
      factsPath = join(candidate, "facts.json");
      sourceName = basename(candidate);
      break;
    }
    if (candidate.endsWith(".json")) {
      factsPath = candidate;
      sourceName = basename(dirname(candidate));
      break;
    }
  }

  if (!factsPath) {
    const available = existsSync(FIXTURES) ? readdirSync(FIXTURES).filter((f) => !f.includes(".")) : [];
    throw new Error(
      `No confirmed facts found for "${arg}". Give a fixture name, a directory holding facts.json, or a facts file.\nFixtures available: ${available.join(", ")}`,
    );
  }

  const slug = as ?? sourceName;
  return { slug, factsPath, fixtureDir: join(FIXTURES, slug), dir: handoffDir(ROOT, slug) };
}

/** Resolves a slug that already has a handoff directory, using its manifest. */
export function resolveFromManifest(slug: string): { target: Target; manifest: HandoffManifest } {
  const dir = handoffDir(ROOT, slug);
  const manifest = readManifest(dir);
  if (!manifest) {
    throw new Error(
      `No handoff round found at out/handoff/${slug}/. Start one with: npm run handoff:emit ${slug}`,
    );
  }
  return {
    target: { slug: manifest.slug, factsPath: manifest.factsPath, fixtureDir: manifest.fixtureDir, dir },
    manifest,
  };
}

/**
 * The Google Maps content refusal, raised before a byte is written or recorded.
 *
 * The scan already exists as a test gate over `__fixtures__/` and `out/handoff/`,
 * but a test runs after the prompt files are on disk and possibly after they
 * have been pasted into a Claude session, which is the moment INV-21 and INV-22
 * are actually broken. So the same scan runs at the write, and at the read of a
 * response coming back from a session.
 *
 * There is no flag that disables it, for the reason ADR-0009 gives for the QA
 * gate: a channel whose gates can be waived is a channel with different rules
 * from the API path, and then the gate means nothing on either.
 */
export class MapsContentRefusal extends Error {
  readonly hits: MapsContentHit[];

  constructor(hits: MapsContentHit[]) {
    super(`Google Maps content markers found in ${hits.length} place(s)`);
    this.name = "MapsContentRefusal";
    this.hits = hits;
  }

  format(): string {
    return [
      formatHits(this.hits),
      "",
      "  Nothing was written and nothing was recorded. There is no flag that turns this scan",
      "  off, the same as the schemas and the QA gate. If a marker reached a prompt, the facts",
      "  behind it are Places derived and the round should not be answered at all: reseed from",
      "  the prospect's own site, their own submission, or public registry data. INV-22.",
    ].join("\n");
  }
}

/** Scans a set of named bodies and refuses the lot if any one of them carries a marker. */
export function guardFiles(files: ReadonlyArray<{ name: string; body: string }>): void {
  const hits: MapsContentHit[] = [];
  for (const file of files) hits.push(...scanText(file.body, file.name));
  if (hits.length > 0) throw new MapsContentRefusal(hits);
}

/**
 * The guard `emitRound` calls before it creates anything, with the file names
 * reported as the paths they would have been written to.
 */
export function emitGuard(dir: string): EmitGuard {
  return (files) => guardFiles(files.map((f) => ({ name: `${rel(dir)}/${f.name}`, body: f.body })));
}

/**
 * Scans what the round already holds: the confirmed facts every prompt is built
 * from, and every response file a session has handed back. Both commands run
 * this, so a pasted-back response carrying a Maps URI is refused at the next
 * emit as well as at the ingest, and in neither case does the pipeline see it.
 */
export function guardRound(target: Target): void {
  const files: Array<{ name: string; body: string }> = [
    { name: rel(target.factsPath), body: readFileSync(target.factsPath, "utf8") },
  ];
  if (existsSync(target.dir)) {
    for (const name of readdirSync(target.dir).sort()) {
      if (!name.endsWith(".response.json")) continue;
      files.push({
        name: `${rel(target.dir)}/${name}`,
        body: readFileSync(join(target.dir, name), "utf8"),
      });
    }
  }
  guardFiles(files);
}

export interface RunOutcome {
  calls: HandoffCall[];
  answered: HandoffCall[];
  pending: HandoffCall[];
  values: Map<number, unknown>;
  unknownFiles: string[];
  manifest: HandoffManifest | null;
  /** Set only when every call was answered and the pipeline ran to the end. */
  result: GenerationResult | null;
}

/**
 * Runs the pipeline with the collecting provider against whatever responses
 * exist on disk. Emit and ingest both call this; they differ only in what they
 * do with the outcome.
 */
export async function runCollected(target: Target): Promise<RunOutcome> {
  // Before anything is read into the pipeline. A marker in the facts or in a
  // response is refused here, so neither command reaches a write or a record.
  guardRound(target);

  const manifest = readManifest(target.dir);
  const { responses, unknownFiles } = readResponses(target.dir, manifest);

  const collector = createHandoffCollector({ responses });
  setProviders({
    models: collector.provider,
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
  });

  const facts = readFacts(target.factsPath);

  // The handoff channel records development and demo fixtures, never a
  // publish run, so it checks against the preview surface's wider provenance
  // allowlist. A fixture that is missing proof.json, or that carries a
  // reviews section with nothing valid behind it, fails here the same way it
  // would fail scripts/preview-demo.ts. Ruling 2026-09-21b, 10l.
  const proof = loadFixtureProof(target.fixtureDir);

  // ADR-0026: a new handoff recording is a new write, so it is written and
  // gated under claims contract 2 (template-owned fields masked from WRITE).
  // The WRITE prompts differ from contract 1's, so a round answered before
  // this change reports prompt drift on its write calls and records nothing
  // until those are re-answered; its plan answer still holds.
  let result: GenerationResult | null = null;
  try {
    result = await generateSite(facts, { proof, surface: "preview", channel: HANDOFF_CHANNEL, claimsContract: HANDOFF_CLAIMS_CONTRACT });
  } catch (err) {
    if (!(err instanceof HandoffPause)) throw err;
  }

  const pending = pendingCalls(collector);
  return {
    calls: collector.calls,
    answered: answeredCalls(collector),
    pending,
    values: collector.values,
    unknownFiles,
    manifest,
    result: pending.length === 0 ? result : null,
  };
}

export function readFacts(factsPath: string): BusinessFacts {
  const raw = JSON.parse(readFileSync(factsPath, "utf8")) as unknown;
  const parsed = BusinessFacts.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  at ${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new Error(`${factsPath} is not valid business_facts:\n${issues.join("\n")}`);
  }
  return parsed.data;
}

/** Prints a handoff failure the way a person reads it, then exits non-zero. */
export function fail(err: unknown): never {
  if (err instanceof MapsContentRefusal) {
    console.error(err.format());
  } else if (err instanceof HandoffResponseError) {
    console.error(err.format());
  } else {
    console.error(err instanceof Error ? err.message : String(err));
  }
  process.exit(1);
}

export function rel(path: string): string {
  return path.startsWith(ROOT) ? path.slice(ROOT.length + 1) : path;
}

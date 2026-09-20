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
  type HandoffManifest,
} from "../src/lib/providers/models/handoff-files";
import { generateSite, type GenerationResult } from "../src/lib/pipeline/run";

export const ROOT = process.cwd();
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

  let result: GenerationResult | null = null;
  try {
    result = await generateSite(facts);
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
  if (err instanceof HandoffResponseError) {
    console.error(err.format());
  } else {
    console.error(err instanceof Error ? err.message : String(err));
  }
  process.exit(1);
}

export function rel(path: string): string {
  return path.startsWith(ROOT) ? path.slice(ROOT.length + 1) : path;
}

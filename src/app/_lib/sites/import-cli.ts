import type { Db } from "@/lib/providers/db/types";
import * as files from "./files";
import * as postgres from "./postgres";
import type { StoreRoots } from "./store";

/**
 * `scripts/import-prospect.ts`, the logic: the prospect writer for postgres
 * mode (ADR-0017, amendment 5). After the flip, nothing reads
 * `data/prospects/`; an operator who prepares a record there (by hand, or
 * `npm run discover` then CONFIRM-grade research) names its slug here and it
 * becomes a `tenants` row in `preview`.
 *
 *   npx tsx --env-file=.env.local scripts/import-prospect.ts [--no-proof] <slug> [<slug> ...]
 *
 * A record with no `proof.json` is refused unless `--no-proof` is passed,
 * with a warning on stderr either way. The consequence is not cosmetic: a
 * plan with a reviews section fails the QA gate under INV-22
 * (`reviews-no-proof-feed`), the failure is recorded, and the preview serves
 * 503 until an operator clears it (the cutover hit exactly this, journal
 * 2026-09-24). With the flag the operator has said they know; without it the
 * slug is not imported.
 *
 * Each record is read by the files backend's own `loadProspect` (so the same
 * zod parse and the same gbp_live refusal) and written by the postgres
 * backend's `saveProspect` (The North's org looked up by name, prospect-stage
 * columns only on an existing slug, `lead_id` never written). Slugs are named
 * one by one on purpose: ADR-0017 decision 6 says the file records are demo
 * data and the tables start empty, so this is not a bulk backfill.
 *
 * Prints the slug and an outcome per line, never a fact value. Exit codes: 0
 * all imported; 1 any slug had no record, was refused for missing proof, or
 * failed; 2 usage; 3 could not run.
 */

export interface ImportIo {
  out: (line: string) => void;
  err: (line: string) => void;
}

export interface ImportDeps {
  db: () => Db;
  roots: StoreRoots;
}

const USAGE = "usage: import-prospect [--no-proof] <slug> [<slug> ...]";
const NO_PROOF_FLAG = "--no-proof";

export async function runImportCli(argv: readonly string[], io: ImportIo, deps: ImportDeps): Promise<number> {
  const allowNoProof = argv.includes(NO_PROOF_FLAG);
  const rest = argv.filter((arg) => arg !== NO_PROOF_FLAG);
  const slugs = rest.filter((arg) => !arg.startsWith("-"));
  if (slugs.length === 0 || slugs.length !== rest.length) {
    io.err(USAGE);
    return 2;
  }

  let db: Db;
  try {
    db = deps.db();
  } catch (err) {
    io.err(`could not run   ${nameOf(err)}`);
    return 3;
  }

  let failures = 0;
  for (const slug of slugs) {
    let record;
    try {
      record = files.loadProspect(slug, deps.roots);
    } catch (err) {
      io.out(`unreadable      ${slug}  ${nameOf(err)}`);
      failures += 1;
      continue;
    }
    if (!record) {
      io.out(`no record       ${slug}  (no facts.json)`);
      failures += 1;
      continue;
    }
    if (record.proof === undefined) {
      warnNoProof(io, slug);
      if (!allowNoProof) {
        io.out(`refused         ${slug}  (no proof.json; pass ${NO_PROOF_FLAG} to import anyway)`);
        failures += 1;
        continue;
      }
    }
    try {
      const existed = (await db.tenants.getBySlug(slug)) !== null;
      await postgres.saveProspect(db, record);
      io.out(`${existed ? "updated " : "imported"}        ${slug}`);
    } catch (err) {
      io.out(`failed          ${slug}  ${nameOf(err)}`);
      failures += 1;
    }
  }
  return failures > 0 ? 1 : 0;
}

/** Loud on purpose: the cutover's preview detour was this, silently. */
function warnNoProof(io: ImportIo, slug: string): void {
  io.err(`WARNING: ${slug} has no proof.json.`);
  io.err("  Any reviews section on this prospect's site will fail the QA gate under INV-22");
  io.err("  (reviews-no-proof-feed), and the preview will serve 503 until an operator clears the failure.");
}

/** Name and kind only: a message could quote a fact value. */
function nameOf(err: unknown): string {
  if (!(err instanceof Error)) return "UnknownError";
  const kind = (err as { kind?: unknown }).kind;
  return typeof kind === "string" ? `${err.name} (${kind})` : err.name;
}

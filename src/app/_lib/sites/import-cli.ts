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
 *   npx tsx --env-file=.env.local scripts/import-prospect.ts <slug> [<slug> ...]
 *
 * Each record is read by the files backend's own `loadProspect` (so the same
 * zod parse and the same gbp_live refusal) and written by the postgres
 * backend's `saveProspect` (The North's org looked up by name, prospect-stage
 * columns only on an existing slug, `lead_id` never written). Slugs are named
 * one by one on purpose: ADR-0017 decision 6 says the file records are demo
 * data and the tables start empty, so this is not a bulk backfill.
 *
 * Prints the slug and an outcome per line, never a fact value. Exit codes: 0
 * all imported; 1 any slug had no record or failed; 2 usage; 3 could not run.
 */

export interface ImportIo {
  out: (line: string) => void;
  err: (line: string) => void;
}

export interface ImportDeps {
  db: () => Db;
  roots: StoreRoots;
}

const USAGE = "usage: import-prospect <slug> [<slug> ...]";

export async function runImportCli(argv: readonly string[], io: ImportIo, deps: ImportDeps): Promise<number> {
  const slugs = argv.filter((arg) => !arg.startsWith("-"));
  if (slugs.length === 0 || slugs.length !== argv.length) {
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

/** Name and kind only: a message could quote a fact value. */
function nameOf(err: unknown): string {
  if (!(err instanceof Error)) return "UnknownError";
  const kind = (err as { kind?: unknown }).kind;
  return typeof kind === "string" ? `${err.name} (${kind})` : err.name;
}

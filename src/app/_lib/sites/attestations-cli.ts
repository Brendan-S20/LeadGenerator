import {
  AttestationStoreError,
  CORRECTION_RESOLUTIONS,
  type AttestationStore,
  type CorrectionResolution,
} from "./attestations";
import { redactLiveLinks } from "@/app/_lib/ops/outbox";
import { PRACTICE_AREA_RULE_LINES, verifiedSourceOf } from "./practice-area-sources";

/**
 * The operator's command for owner fact reports (L10-kk2), the logic. A report
 * holds checkout for its tenant until an operator resolves it here, with a
 * name, like the stock and photo CLIs take one (ADR-0022: the console gains no
 * write for this; INV-28 clause 5 stands).
 *
 *   npm run facts:corrections -- list <slug>
 *   npm run facts:corrections -- resolve <slug> <id> --outcome facts_updated|no_change_needed --operator "First Last"
 *
 * `facts_updated`: the record was corrected (and the site regenerated from
 * it), so the owner confirms the new version before a plan opens.
 * `no_change_needed`: the operator checked and the record stands; the owner
 * confirms the same version. Either way the owner confirms again: resolving
 * never confirms on anyone's behalf. No free text is taken from the operator.
 *
 * A report naming `practiceArea` (docs/03 ruling kk27, item 2) resolves only
 * with `--verified-source "<name>"`, one of the ruling's sources, recorded
 * with the resolution. 0021's resolution columns (resolved_at, resolved_by,
 * resolution) cannot hold it, so until a migration adds a column for it such
 * a report is refused with the source named, never resolved without it.
 *
 * The wrapper is `scripts/fact-corrections.ts` (`npm run facts:corrections`);
 * it calls `runFactCorrectionsCli(process.argv.slice(2), io, { store:
 * attestationStoreFor() })` and exits with the code. Exit codes: 0 done; 1 refused (unknown id, another
 * tenant's id, already resolved); 2 usage; 3 could not run.
 */

export interface FactCorrectionsIo {
  out: (line: string) => void;
  err: (line: string) => void;
}

export interface FactCorrectionsCliDeps {
  /** The guarded store; null when postgres has no provider tables for it yet. */
  readonly store: AttestationStore | null;
  readonly now?: () => Date;
}

const USAGE = [
  "usage: npm run facts:corrections -- list <slug>",
  `       npm run facts:corrections -- resolve <slug> <id> --outcome ${CORRECTION_RESOLUTIONS.join("|")} --operator "First Last" [--verified-source "<name>"]`,
  ...PRACTICE_AREA_RULE_LINES,
].join("\n");

function isResolution(value: string | undefined): value is CorrectionResolution {
  return typeof value === "string" && (CORRECTION_RESOLUTIONS as readonly string[]).includes(value);
}

export async function runFactCorrectionsCli(argv: readonly string[], io: FactCorrectionsIo, deps: FactCorrectionsCliDeps): Promise<number> {
  const [command, slug, ...rest] = argv;
  if ((command !== "list" && command !== "resolve") || !slug) {
    io.err(USAGE);
    return 2;
  }
  if (!deps.store) {
    io.err("fact-corrections: no store for this backend (postgres needs Db.factAttestations and Db.factCorrections). Nothing was changed.");
    return 3;
  }

  if (command === "list") {
    if (rest.length > 0) {
      io.err(USAGE);
      return 2;
    }
    try {
      const rows = await deps.store.corrections.listBySlug(slug);
      if (rows.length === 0) io.out(`${slug}: no reports`);
      for (const row of rows) {
        const state = row.resolvedAt ? `resolved ${row.resolution} by ${row.resolvedBy} at ${row.resolvedAt}` : "OPEN, checkout held";
        io.out(`${row.id}  reported ${row.reportedAt}  ${state}`);
        io.out(`  facts: ${row.fields.length > 0 ? row.fields.join(", ") : "(none named)"}  version ${row.factsVersion.slice(0, 12)}`);
        // KK6-N1: a credential-bearing link in the note is cut to its origin, as on /ops.
        if (row.note) io.out(`  note: ${redactLiveLinks(row.note.replace(/\n/g, " / "))}`);
      }
      return 0;
    } catch (err) {
      io.err(`fact-corrections: could not read (${err instanceof Error ? err.message : "unknown error"})`);
      return 3;
    }
  }

  const [id, ...flags] = rest;
  let outcome: string | undefined;
  let operator: string | undefined;
  let sourceArg: string | undefined;
  for (let i = 0; i < flags.length; i += 1) {
    const flag = flags[i];
    const value = flags[i + 1];
    if (flag === "--outcome" && value !== undefined) outcome = value;
    else if (flag === "--operator" && value !== undefined) operator = value;
    else if (flag === "--verified-source" && value !== undefined) sourceArg = value;
    else {
      io.err(USAGE);
      return 2;
    }
    i += 1;
  }
  if (!id || !isResolution(outcome) || !operator || operator.trim() === "") {
    io.err(USAGE);
    return 2;
  }

  // Ruling kk27 item 2: a report naming the practice area needs a named
  // source; a source given for any other report is refused, so nothing
  // implies it was recorded.
  let namesArea: boolean;
  try {
    const report = (await deps.store.corrections.listBySlug(slug)).find((c) => c.id === id);
    namesArea = (report?.fields as readonly string[] | undefined)?.includes("practiceArea") ?? false;
  } catch (err) {
    io.err(`fact-corrections: could not read (${err instanceof Error ? err.message : "unknown error"}). Nothing was changed.`);
    return 3;
  }
  const source = sourceArg === undefined ? null : verifiedSourceOf(sourceArg);
  if (namesArea ? source === null : sourceArg !== undefined) {
    io.err(USAGE);
    return 2;
  }
  if (namesArea) {
    io.err(
      `fact-corrections: refused. This report names the practice area, and its resolution must record the source checked (${source}); 0021's resolution columns cannot record the source yet. Nothing was changed; a migration adding the source comes first.`,
    );
    return 1;
  }

  try {
    const resolved = await deps.store.corrections.resolve(slug, id, {
      resolvedBy: operator.trim(),
      resolvedAt: (deps.now ?? (() => new Date()))().toISOString(),
      resolution: outcome,
    });
    io.out(`${slug}: report ${resolved.id} resolved ${resolved.resolution} by ${resolved.resolvedBy}. The owner confirms the facts again before a plan opens.`);
    return 0;
  } catch (err) {
    if (err instanceof AttestationStoreError && (err.code === "not_found" || err.code === "already_resolved")) {
      io.err(`fact-corrections: refused, ${err.code === "not_found" ? "no such open report for this tenant" : "already resolved"}. Nothing was changed.`);
      return 1;
    }
    io.err(`fact-corrections: could not resolve (${err instanceof Error ? err.message : "unknown error"}). Nothing was changed.`);
    return 3;
  }
}

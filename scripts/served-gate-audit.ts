/**
 * The stored-version dry run: `gateServedBytes` over every stored ready
 * version, READ ONLY, counts only. docs/03, "Ruling 2026-09-30 (sprint
 * kk20)", carried item 2; Brendan's approval in the journal, 2026-09-30.
 *
 *   DATA_BACKEND=files npx tsx scripts/served-gate-audit.ts                    local store
 *   npx tsx --env-file=.env.local scripts/served-gate-audit.ts                 whatever .env.local selects
 *   ... scripts/served-gate-audit.ts --ids-to=/path/new-file.tsv               also writes flagged version ids
 *
 * Refuses (exit 3) unless DATA_BACKEND is set, and prints what it read. No
 * write, no regenerate, no promote, no audit row, no email. Prints counts and
 * blocker rule ids only, never a slug, name, URL, token or copy. The optional
 * ids file holds version ids and reasons only, for a later, separately
 * approved regenerate. Logic and tests: src/app/_lib/sites/served-gate-audit.ts.
 *
 * The backend check runs before the store modules load, because they read
 * DATA_BACKEND at import.
 */
const raw = process.env.DATA_BACKEND?.trim() ?? "";
if (raw !== "files" && raw !== "postgres") {
  process.stdout.write(`served-gate-audit, read only. DATA_BACKEND read: ${raw === "" ? "(not set)" : "(not a backend)"}\n`);
  process.stderr.write("refused: set DATA_BACKEND to files or postgres; this audit never guesses which store is the truth.\n");
  process.exit(3);
}

import("../src/app/_lib/sites/served-gate-audit")
  .then(({ runServedGateAuditCli }) =>
    runServedGateAuditCli(process.argv.slice(2), process.env, {
      out: (line) => process.stdout.write(`${line}\n`),
      err: (line) => process.stderr.write(`${line}\n`),
    }),
  )
  .then(
    (code) => process.exit(code),
    (err: unknown) => {
      process.stderr.write(`served-gate-audit: could not run (${err instanceof Error ? err.name : "error"})\n`);
      process.exit(3);
    },
  );

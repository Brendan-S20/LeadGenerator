/**
 * KK23-F5a's count, READ ONLY, counts only: tenants per subscription state,
 * and for paid tenants (active, past_due, canceled) whether a confirmation of
 * the served version's facts version exists (the test KK6-F5's
 * `paidFactsRefusal` applies). For the flag-flip commit's journal.
 *
 *   DATA_BACKEND=files npx tsx scripts/facts-confirm-audit.ts                  local store
 *   npx tsx --env-file=.env.local scripts/facts-confirm-audit.ts               whatever .env.local selects
 *
 * Refuses (exit 3) unless DATA_BACKEND is set, and prints what it read. No
 * write of any kind. Prints counts and error class names only, never a slug,
 * id, name, address or copy. Logic and tests: src/app/_lib/ops/facts-confirm-audit.ts.
 *
 * The backend check runs before the store modules load, because they read
 * DATA_BACKEND at import.
 */
// A module, so its names do not share the global scope with the other scripts.
export {};

const raw = process.env.DATA_BACKEND?.trim() ?? "";
if (raw !== "files" && raw !== "postgres") {
  process.stdout.write(`facts-confirm-audit, read only. DATA_BACKEND read: ${raw === "" ? "(not set)" : "(not a backend)"}\n`);
  process.stderr.write("refused: set DATA_BACKEND to files or postgres; this audit never guesses which store is the truth.\n");
  process.exit(3);
}

import("../src/app/_lib/ops/facts-confirm-audit")
  .then(({ runFactsConfirmAuditCli }) =>
    runFactsConfirmAuditCli(process.argv.slice(2), process.env, {
      out: (line) => process.stdout.write(`${line}\n`),
      err: (line) => process.stderr.write(`${line}\n`),
    }),
  )
  .then(
    (code) => process.exit(code),
    (err: unknown) => {
      process.stderr.write(`facts-confirm-audit: could not run (${err instanceof Error ? err.name : "error"})\n`);
      process.exit(3);
    },
  );

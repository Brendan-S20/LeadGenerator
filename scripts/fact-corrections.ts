import { attestationStoreFor } from "../src/app/_lib/sites/attestations";
import { runFactCorrectionsCli } from "../src/app/_lib/sites/attestations-cli";

/**
 * `npm run facts:corrections -- list <slug>` and
 * `npm run facts:corrections -- resolve <slug> <id> --outcome facts_updated|no_change_needed --operator "First Last"`,
 * plus `--verified-source "<name>"` for a report naming the practice area (docs/03 ruling kk27; docs/11).
 * L10-kk2: an owner's report that a fact is wrong holds checkout until an
 * operator resolves it here. The logic and exit codes are in
 * src/app/_lib/sites/attestations-cli.ts. The backend follows DATA_BACKEND;
 * postgres refuses (exit 3) until the db provider carries the fact tables.
 */
runFactCorrectionsCli(
  process.argv.slice(2),
  { out: (line) => console.log(line), err: (line) => console.error(line) },
  { store: attestationStoreFor() },
).then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(`facts:corrections: could not run (${err instanceof Error ? err.name : "error"})`);
    process.exit(3);
  },
);

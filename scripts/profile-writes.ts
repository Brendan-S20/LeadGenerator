/**
 * The operator's CLI for profile writes that are stuck (issue #64), run on the
 * operator's own machine against the postgres backing. The logic and its tests
 * are in src/app/_lib/gbp/ops-settle-writes.ts and its test.
 *
 *   npm run profile-writes -- list <tenant>
 *   npm run profile-writes -- written <tenant> <attemptId> --operator "First Last" --reason <code>
 *   npm run profile-writes -- not-written <tenant> <attemptId> --operator "First Last" --reason <code>
 */
import { selectDataBackend } from "../src/app/_lib/data-backend";
import { settleWriteByHand } from "../src/app/_lib/gbp/ops-settle-writes";
import { profileWriteAttemptsFor } from "../src/app/_lib/gbp/write-attempts";
import { opsAccounts } from "../src/app/_lib/ops/accounts-db";
import { replyWiring } from "../src/app/_lib/review-replies/wiring";

async function main(): Promise<number> {
  const { gbpStore } = replyWiring();
  // Without postgres the store is this process's memory, which holds nothing.
  if (selectDataBackend() !== "postgres" || !gbpStore) {
    process.stderr.write("the postgres backing is not configured; nothing changed\n");
    return 4;
  }
  return settleWriteByHand(process.argv.slice(2), {
    gbpStore,
    attempts: profileWriteAttemptsFor(gbpStore),
    accounts: opsAccounts(),
    out: (line) => process.stdout.write(`${line}\n`),
  });
}

main().then(
  (code) => (process.exitCode = code),
  () => {
    process.stderr.write("profile-writes failed; run `list` to see whether the write is still open\n");
    process.exitCode = 1;
  },
);

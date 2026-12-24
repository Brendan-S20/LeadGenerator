/**
 * The operator's CLI for review replies we could not confirm (issue #69), run
 * on the operator's own machine against the postgres backing. The logic and its
 * tests are in src/app/_lib/review-replies/ops-settle.ts and its test.
 *
 *   npm run review-attempts -- list <tenant>
 *   npm run review-attempts -- posted <tenant> <reviewId> --operator "First Last" --reason <code>
 *   npm run review-attempts -- not-posted <tenant> <reviewId> --operator "First Last" --reason <code>
 */
import { selectDataBackend } from "../src/app/_lib/data-backend";
import { opsAccounts } from "../src/app/_lib/ops/accounts-db";
import { settleByHand } from "../src/app/_lib/review-replies/ops-settle";
import { replyWiring } from "../src/app/_lib/review-replies/wiring";

async function main(): Promise<number> {
  const { gbpStore, replies } = replyWiring();
  // Without postgres the reply store is this process's memory, which holds nothing.
  if (selectDataBackend() !== "postgres" || !gbpStore) {
    process.stderr.write("the postgres backing is not configured; nothing changed\n");
    return 4;
  }
  return settleByHand(process.argv.slice(2), { gbpStore, replies, accounts: opsAccounts(), out: (line) => process.stdout.write(`${line}\n`) });
}

main().then(
  (code) => (process.exitCode = code),
  () => {
    process.stderr.write("review-attempts failed; nothing further was done\n");
    process.exitCode = 1;
  },
);

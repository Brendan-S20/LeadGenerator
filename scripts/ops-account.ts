/**
 * The operator-account CLI. ADR-0022 decision 3, migration 0014, sprint
 * 2026-09-26-x; since sprint ll1, ADR-0029 Deploy A and migration 0024: email
 * is the sign-in key. Operator tooling, run by Brendan on his own machine
 * against the postgres backing. There is no web setup page (ADR-0029 decision
 * 3); this is how an operator account is made.
 *
 *   npm run ops-account -- create    --email <address> "<display name>"
 *   npm run ops-account -- set-email --email <address> "<display name>"
 *   npm run ops-account -- rotate    --email <address>   (or "<display name>")
 *   npm run ops-account -- disable   --email <address>   (or "<display name>")
 *   npm run ops-account -- revoke-session "<session id>"
 *   npm run ops-account -- list
 *
 * The logic and its tests live in src/app/_lib/ops/ops-account-cli.ts; this file
 * binds it to the process: a no-echo password prompt (create, set-email and
 * rotate) and the postgres accounts backend. The password is typed by a human,
 * never generated into a file and never printed back.
 *
 * JOIN POINT (WIRED, sprint 2026-09-26-x): `opsAccountsBackend` returns the
 * postgres `OpsAccounts` over migration 0014's three tables,
 * `postgresOpsAccountsBacking()` from src/app/_lib/ops/accounts-db.ts, which
 * builds the db provider's `postgresOpsAccounts` adapter (service-role client
 * from the environment) and wraps its conflict semantics for this CLI. This
 * mirrors scripts/stock.ts's `stockTablesFrom(sharedPostgresDb())` join point:
 * the db provider is integrations-engineer territory. When the environment has
 * no service-role key, construction throws `DbError` kind `not_configured`,
 * caught below, and the CLI reports the backend is unavailable and changes
 * nothing.
 */
import { createInterface, type Interface } from "node:readline";
import { runOpsAccountCli } from "../src/app/_lib/ops/ops-account-cli";
import { postgresOpsAccountsBacking, type OpsAccounts } from "../src/app/_lib/ops/accounts-db";

function opsAccountsBackend(): OpsAccounts {
  return postgresOpsAccountsBacking();
}

/** Reads one line with the echo suppressed, so a typed password never lands on
 * screen, in scrollback or in a terminal recording. */
function readSecret(prompt: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true }) as Interface & {
      _writeToOutput?: (chunk: string) => void;
    };
    let muted = false;
    rl._writeToOutput = (chunk: string) => {
      if (!muted) process.stdout.write(chunk);
      else if (chunk.includes("\n") || chunk.includes("\r")) process.stdout.write("\n");
    };
    rl.question(prompt, (answer) => {
      rl.close();
      resolve(answer);
    });
    muted = true;
  });
}

const io = {
  out: (line: string) => process.stdout.write(`${line}\n`),
  err: (line: string) => process.stderr.write(`${line}\n`),
};

let accounts!: OpsAccounts;
try {
  accounts = opsAccountsBackend();
} catch (error) {
  io.err(`unavailable: ${error instanceof Error ? error.message : "unknown"}`);
  process.exit(4);
}

runOpsAccountCli(process.argv.slice(2), io, { accounts, readSecret }).then(
  (code) => process.exit(code),
  (error: unknown) => {
    io.err(`failed: ${error instanceof Error ? error.name : "UnknownError"}`);
    process.exit(3);
  },
);

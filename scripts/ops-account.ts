/**
 * The operator-account CLI. ADR-0022 decision 3, migration 0014, sprint
 * 2026-09-26-x. Operator tooling, run by Brendan against the postgres backing.
 * No email anywhere.
 *
 *   npm run ops-account -- create  "<display name>"
 *   npm run ops-account -- rotate  "<display name>"
 *   npm run ops-account -- disable "<display name>"
 *   npm run ops-account -- revoke-session "<session id>"
 *   npm run ops-account -- list
 *
 * The logic and its tests live in src/app/_lib/ops/ops-account-cli.ts; this file
 * binds it to the process: a no-echo passphrase prompt (create and rotate) and
 * the postgres accounts backend. The passphrase is typed by a human, never
 * generated into a file and never printed back.
 *
 * JOIN POINT (queen / integrations-engineer): `opsAccountsBackend` must return a
 * postgres `OpsAccounts` over migration 0014's three tables. The interface and
 * the reference behavior are in src/app/_lib/ops/accounts-db.ts. This mirrors
 * scripts/stock.ts's `stockTablesFrom(sharedPostgresDb())` join point: the db
 * provider is integrations-engineer territory, so the platform slice defines the
 * interface, ships the in-memory backing for tests, and leaves this one
 * construction for the db provider addition. Until it is wired, the CLI reports
 * the backend is unavailable and changes nothing.
 */
import { createInterface, type Interface } from "node:readline";
import { runOpsAccountCli } from "../src/app/_lib/ops/ops-account-cli";
import { OpsAccountUnavailableError, type OpsAccounts } from "../src/app/_lib/ops/accounts-db";

function opsAccountsBackend(): OpsAccounts {
  throw new OpsAccountUnavailableError(
    "postgres OpsAccounts is not wired: implement the JOIN POINT in src/app/_lib/ops/accounts-db.ts " +
      "(a postgres OpsAccounts over the three tables of migration 0014) and return it from opsAccountsBackend in scripts/ops-account.ts",
  );
}

/** Reads one line with the echo suppressed, so a typed passphrase never lands on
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

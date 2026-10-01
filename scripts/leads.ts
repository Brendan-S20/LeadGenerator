/**
 * The operator's lead CLI (ADR-0028 decision 5). Logic and tests in
 * src/app/_lib/leads/requester-cli.ts; this binds it to the process.
 * Prints counts only; journal the count, never the requester's details.
 *
 *   npm run leads -- delete --slug <tenant> --phone <number>
 *   npm run leads -- delete --slug <tenant> --email <address>
 */
import { runRequesterCli } from "../src/app/_lib/leads/requester-cli";

const io = {
  out: (line: string) => process.stdout.write(`${line}\n`),
  err: (line: string) => process.stderr.write(`${line}\n`),
};

runRequesterCli(process.argv.slice(2), io).then(
  (code) => process.exit(code),
  (error: unknown) => {
    io.err(`failed: ${error instanceof Error ? error.name : "UnknownError"}`);
    process.exit(3);
  },
);

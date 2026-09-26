import { hashOperatorSecret } from "./gate";
import {
  OpsAccountConflictError,
  OpsAccountUnavailableError,
  type OpsAccounts,
} from "./accounts-db";

/**
 * The operator-account CLI's logic, bound to a process in scripts/ops-account.ts.
 * ADR-0022 decision 3, sprint 2026-09-26-x. Operator tooling, run by Brendan on
 * his machine against the postgres backing; there is no email anywhere in it.
 *
 *   npm run ops-account -- create  "<display name>"
 *   npm run ops-account -- rotate  "<display name>"
 *   npm run ops-account -- disable "<display name>"
 *   npm run ops-account -- revoke-session "<session id>"
 *   npm run ops-account -- list
 *
 * THE PASSPHRASE IS TYPED BY A HUMAN, never generated into a file and never
 * printed back. `create` and `rotate` read it from an interactive, no-echo
 * prompt (twice, and it must match), hash it with scrypt (gate.ts) and store
 * only the hash. The logic takes the reader as a dependency so it tests without
 * a TTY. Ids are printed (they are not secrets); passphrases and hashes are not.
 */

export const OPERATOR_PASSPHRASE_MIN_LENGTH = 12;

export interface OpsAccountCliIo {
  out(line: string): void;
  err(line: string): void;
}

export interface OpsAccountCliDeps {
  accounts: OpsAccounts;
  /** Reads one secret from a human with no echo. Called twice for a confirm. */
  readSecret(prompt: string): Promise<string>;
}

const USAGE = [
  "usage:",
  '  ops-account create  "<display name>"',
  '  ops-account rotate  "<display name>"',
  '  ops-account disable "<display name>"',
  '  ops-account revoke-session "<session id>"',
  "  ops-account list",
].join("\n");

export async function runOpsAccountCli(
  argv: readonly string[],
  io: OpsAccountCliIo,
  deps: OpsAccountCliDeps,
): Promise<number> {
  const [verb, ...rest] = argv;
  try {
    switch (verb) {
      case "create":
        return await create(rest, io, deps);
      case "rotate":
        return await rotate(rest, io, deps);
      case "disable":
        return await disable(rest, io, deps);
      case "revoke-session":
        return await revokeSession(rest, io, deps);
      case "list":
        return await list(io, deps);
      default:
        io.err(USAGE);
        return 1;
    }
  } catch (error) {
    if (error instanceof OpsAccountUnavailableError) {
      io.err(`unavailable: ${error.message}`);
      return 4;
    }
    if (error instanceof OpsAccountConflictError) {
      io.err(`refused: ${error.message}`);
      return 2;
    }
    io.err(`failed: ${error instanceof Error ? error.name : "UnknownError"}`);
    return 3;
  }
}

async function readNewSecret(io: OpsAccountCliIo, deps: OpsAccountCliDeps): Promise<string | null> {
  const first = await deps.readSecret("New passphrase: ");
  if (first.trim().length < OPERATOR_PASSPHRASE_MIN_LENGTH) {
    io.err(`passphrase must be at least ${OPERATOR_PASSPHRASE_MIN_LENGTH} characters`);
    return null;
  }
  const again = await deps.readSecret("Confirm passphrase: ");
  if (first !== again) {
    io.err("passphrases did not match");
    return null;
  }
  return first;
}

async function create(rest: readonly string[], io: OpsAccountCliIo, deps: OpsAccountCliDeps): Promise<number> {
  const displayName = (rest[0] ?? "").trim();
  if (displayName.length === 0) {
    io.err(USAGE);
    return 1;
  }
  const secret = await readNewSecret(io, deps);
  if (secret === null) return 2;
  const op = await deps.accounts.createOperator({ displayName, secretScrypt: hashOperatorSecret(secret) });
  io.out(`created ${op.id}  ${op.displayName}`);
  return 0;
}

async function rotate(rest: readonly string[], io: OpsAccountCliIo, deps: OpsAccountCliDeps): Promise<number> {
  const displayName = (rest[0] ?? "").trim();
  if (displayName.length === 0) {
    io.err(USAGE);
    return 1;
  }
  const op = await deps.accounts.findOperatorByDisplayName(displayName);
  if (op === null) {
    io.err(`no operator "${displayName}"`);
    return 2;
  }
  const secret = await readNewSecret(io, deps);
  if (secret === null) return 2;
  await deps.accounts.setOperatorSecret(op.id, hashOperatorSecret(secret));
  io.out(`rotated ${op.id}  ${op.displayName}`);
  return 0;
}

async function disable(rest: readonly string[], io: OpsAccountCliIo, deps: OpsAccountCliDeps): Promise<number> {
  const displayName = (rest[0] ?? "").trim();
  if (displayName.length === 0) {
    io.err(USAGE);
    return 1;
  }
  const op = await deps.accounts.findOperatorByDisplayName(displayName);
  if (op === null) {
    io.err(`no operator "${displayName}"`);
    return 2;
  }
  await deps.accounts.disableOperator(op.id);
  io.out(`disabled ${op.id}  ${op.displayName}`);
  return 0;
}

async function revokeSession(rest: readonly string[], io: OpsAccountCliIo, deps: OpsAccountCliDeps): Promise<number> {
  const sessionId = (rest[0] ?? "").trim();
  if (sessionId.length === 0) {
    io.err(USAGE);
    return 1;
  }
  await deps.accounts.revokeSession(sessionId);
  io.out(`revoked ${sessionId}`);
  return 0;
}

async function list(io: OpsAccountCliIo, deps: OpsAccountCliDeps): Promise<number> {
  const operators = await deps.accounts.listOperators();
  if (operators.length === 0) {
    io.out("(no operators)");
    return 0;
  }
  for (const op of operators) {
    const state = op.disabledAt === null ? "active" : `disabled ${op.disabledAt}`;
    io.out(`${op.id}  ${op.displayName}  (${state})`);
  }
  return 0;
}

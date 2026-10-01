import { hashOperatorSecret } from "./gate";
import {
  hasEmailAccounts,
  OpsAccountConflictError,
  OpsAccountUnavailableError,
  type OpsAccounts,
  type OpsEmailAccounts,
  type OpsOperatorRecord,
} from "./accounts-db";
import { operatorEmail } from "./operator-email";
import { passwordRefusal, PASSWORD_REFUSAL_TEXT } from "./operator-password";

/**
 * The operator-account CLI's logic, bound to a process in scripts/ops-account.ts.
 * ADR-0022 decision 3, and since sprint ll1 ADR-0029 Deploy A: email is the
 * sign-in key and the display name the audit label. Run by Brendan on his own
 * machine against the postgres backing. No web setup page exists (ADR-0029
 * decision 3); this is the only way an operator account is made.
 *
 *   npm run ops-account -- create --email <address> "<display name>"
 *   npm run ops-account -- set-email --email <address> "<display name>"
 *   npm run ops-account -- rotate --email <address>      (or "<display name>")
 *   npm run ops-account -- disable --email <address>     (or "<display name>")
 *   npm run ops-account -- revoke-session "<session id>"
 *   npm run ops-account -- list
 *
 * THE PASSWORD IS TYPED BY A HUMAN, never generated into a file and never
 * printed back. `create`, `set-email` and `rotate` read it from an
 * interactive, no-echo prompt, check it against ADR-0029 decision 2's rules
 * (`operator-password.ts`) before asking for the confirm, require the two to
 * match, hash it with scrypt (gate.ts) and store only the hash. The logic
 * takes the reader as a dependency so it tests without a TTY. Ids and emails
 * are printed; passwords and hashes are not.
 *
 * `create` requires `--email`: an operator with no email cannot sign in once
 * Deploy B removes display-name sign-in. `set-email` and `rotate` revoke every
 * session of the operator (decision 7); `disable` does too, beside the row
 * check that already refuses a disabled operator's sessions.
 *
 * The email verbs need the backing's email methods (`OpsEmailAccounts`). On a
 * backing without them (the postgres adapter before the ADR-0029 join point
 * lands) they report unavailable, exit 4, before reading any password.
 */

export interface OpsAccountCliIo {
  out(line: string): void;
  err(line: string): void;
}

export interface OpsAccountCliDeps {
  accounts: OpsAccounts;
  /** Reads one secret from a human with no echo. Called twice for a confirm. */
  readSecret(prompt: string): Promise<string>;
  now?: () => Date;
}

const USAGE = [
  "usage:",
  '  ops-account create    --email <address> "<display name>"',
  '  ops-account set-email --email <address> "<display name>"',
  '  ops-account rotate    --email <address>   (or "<display name>")',
  '  ops-account disable   --email <address>   (or "<display name>")',
  '  ops-account revoke-session "<session id>"',
  "  ops-account list",
].join("\n");

const NO_EMAIL_BACKING = "this backend has no operator email support yet (ADR-0029 join point); nothing changed";

class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UsageError";
  }
}

/** `--email <address>` (or `--email=<address>`) and the positionals, in any order. */
function parseArgs(rest: readonly string[]): { email: string | null; positionals: string[] } {
  let email: string | null = null;
  const positionals: string[] = [];
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i] as string;
    if (arg === "--email") {
      const value = rest[i + 1];
      if (value === undefined) throw new UsageError("--email needs an address");
      email = value;
      i += 1;
    } else if (arg.startsWith("--email=")) {
      email = arg.slice("--email=".length);
    } else if (arg.startsWith("--")) {
      throw new UsageError(`unknown flag ${arg}`);
    } else {
      positionals.push(arg);
    }
  }
  return { email, positionals };
}

/** The normalized address, or a usage error naming the problem. */
function requireEmail(raw: string | null, verb: string): string {
  if (raw === null) throw new UsageError(`${verb} needs --email <address> (ADR-0029: email is the sign-in key)`);
  const email = operatorEmail(raw);
  if (email === null) throw new UsageError(`"${raw}" is not an email address`);
  return email;
}

function emailAccounts(deps: OpsAccountCliDeps): OpsAccounts & OpsEmailAccounts {
  if (!hasEmailAccounts(deps.accounts)) throw new OpsAccountUnavailableError(NO_EMAIL_BACKING);
  return deps.accounts;
}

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
      case "set-email":
        return await setEmail(rest, io, deps);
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
    if (error instanceof UsageError) {
      io.err(error.message);
      io.err(USAGE);
      return 1;
    }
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

/** Reads a new password twice under the ADR-0029 rules, or null after saying why. */
async function readNewPassword(io: OpsAccountCliIo, deps: OpsAccountCliDeps, email: string | null): Promise<string | null> {
  const first = await deps.readSecret("New password: ");
  const refusal = passwordRefusal(first, { email });
  if (refusal !== null) {
    io.err(`${PASSWORD_REFUSAL_TEXT[refusal]} (${refusal})`);
    return null;
  }
  const again = await deps.readSecret("Confirm password: ");
  if (first !== again) {
    io.err("passwords did not match");
    return null;
  }
  return first;
}

const plural = (n: number) => `${n} session${n === 1 ? "" : "s"} revoked`;

async function create(rest: readonly string[], io: OpsAccountCliIo, deps: OpsAccountCliDeps): Promise<number> {
  const { email: rawEmail, positionals } = parseArgs(rest);
  const displayName = (positionals[0] ?? "").trim();
  if (displayName.length === 0) throw new UsageError('create needs a display name, e.g. "Brendan"');
  const email = requireEmail(rawEmail, "create");
  const accounts = emailAccounts(deps);
  const password = await readNewPassword(io, deps, email);
  if (password === null) return 2;
  const now = deps.now?.() ?? new Date();
  const op = await accounts.createEmailOperator({ displayName, email, secretScrypt: hashOperatorSecret(password), passwordChangedAt: now });
  io.out(`created ${op.id}  ${op.displayName}  ${op.email}`);
  return 0;
}

async function setEmail(rest: readonly string[], io: OpsAccountCliIo, deps: OpsAccountCliDeps): Promise<number> {
  const { email: rawEmail, positionals } = parseArgs(rest);
  const displayName = (positionals[0] ?? "").trim();
  if (displayName.length === 0) throw new UsageError('set-email needs the operator\'s display name, e.g. "Brendan"');
  const email = requireEmail(rawEmail, "set-email");
  const accounts = emailAccounts(deps);
  const op = await accounts.findOperatorByDisplayName(displayName);
  if (op === null) {
    io.err(`no operator "${displayName}"`);
    return 2;
  }
  const password = await readNewPassword(io, deps, email);
  if (password === null) return 2;
  const now = deps.now?.() ?? new Date();
  await accounts.setOperatorEmail(op.id, { email, secretScrypt: hashOperatorSecret(password), passwordChangedAt: now });
  const revoked = await accounts.revokeOperatorSessions(op.id, { at: now });
  io.out(`email set ${op.id}  ${op.displayName}  ${email}  (${plural(revoked)})`);
  return 0;
}

/** The operator a verb names, by `--email` or by display name, or null after saying so. */
async function resolveOperator(
  rest: readonly string[],
  io: OpsAccountCliIo,
  deps: OpsAccountCliDeps,
  verb: string,
): Promise<{ op: OpsOperatorRecord; email: string | null } | null> {
  const { email: rawEmail, positionals } = parseArgs(rest);
  if (rawEmail !== null) {
    const email = requireEmail(rawEmail, verb);
    const op = await emailAccounts(deps).findOperatorByEmail(email);
    if (op === null) {
      io.err(`no operator with email ${email}`);
      return null;
    }
    return { op, email };
  }
  const displayName = (positionals[0] ?? "").trim();
  if (displayName.length === 0) throw new UsageError(`${verb} needs --email <address> or a display name`);
  const op = await deps.accounts.findOperatorByDisplayName(displayName);
  if (op === null) {
    io.err(`no operator "${displayName}"`);
    return null;
  }
  const email = hasEmailAccounts(deps.accounts) ? ((await deps.accounts.getOperatorCredential(op.id))?.email ?? null) : null;
  return { op, email };
}

async function rotate(rest: readonly string[], io: OpsAccountCliIo, deps: OpsAccountCliDeps): Promise<number> {
  const found = await resolveOperator(rest, io, deps, "rotate");
  if (found === null) return 2;
  const { op, email } = found;
  const password = await readNewPassword(io, deps, email);
  if (password === null) return 2;
  const secretScrypt = hashOperatorSecret(password);
  if (!hasEmailAccounts(deps.accounts)) {
    // A backing without the email methods: today's rotate, which the row's
    // new hash alone cannot revoke sessions for. Said, not hidden.
    await deps.accounts.setOperatorSecret(op.id, secretScrypt);
    io.out(`rotated ${op.id}  ${op.displayName}  (sessions not revoked: ${NO_EMAIL_BACKING.split(";")[0]})`);
    return 0;
  }
  const now = deps.now?.() ?? new Date();
  await deps.accounts.setOperatorPassword(op.id, { secretScrypt, passwordChangedAt: now });
  const revoked = await deps.accounts.revokeOperatorSessions(op.id, { at: now });
  io.out(`rotated ${op.id}  ${op.displayName}  (${plural(revoked)})`);
  return 0;
}

async function disable(rest: readonly string[], io: OpsAccountCliIo, deps: OpsAccountCliDeps): Promise<number> {
  const found = await resolveOperator(rest, io, deps, "disable");
  if (found === null) return 2;
  const { op } = found;
  await deps.accounts.disableOperator(op.id);
  const revoked = hasEmailAccounts(deps.accounts) ? await deps.accounts.revokeOperatorSessions(op.id) : 0;
  io.out(`disabled ${op.id}  ${op.displayName}  (${plural(revoked)})`);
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
  const withEmail = hasEmailAccounts(deps.accounts) ? deps.accounts : null;
  for (const op of operators) {
    const state = op.disabledAt === null ? "active" : `disabled ${op.disabledAt}`;
    const email = withEmail ? ((await withEmail.getOperatorCredential(op.id))?.email ?? "(no email)") : "(email unknown)";
    io.out(`${op.id}  ${op.displayName}  ${email}  (${state})`);
  }
  return 0;
}

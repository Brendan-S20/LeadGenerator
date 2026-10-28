import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { isDbError } from "@/lib/providers/db";
// The leaf module, not the outbound index: this is a transactional path, and
// INV-8 keeps the outbound client out of it. Only the pure function comes in.
import { normalizeEmail } from "@/lib/providers/outbound/normalize";

/**
 * Accounts, email-keyed. No passwords, no external auth service, per the
 * sprint 2026-09-21-e contract; the account row exists only to give a
 * subscription record something stable to point at across magic-link
 * sign-ins.
 *
 * A new account's id is deterministic from the normalized email (`acct_` plus
 * a truncated sha256, not reversible in practice but not treated as a secret
 * either). In postgres an existing row may carry another id (issue #102), so
 * there the email, unique in the table, is what finds the account, and
 * `getOrCreateAccount` returns that row rather than inventing a second id.
 *
 * Backends (ADR-0017; `DATA_BACKEND` is read once, at module load; `root` is
 * the files backend's configuration and is ignored in postgres mode):
 *   - files: `data/accounts/<id>.json`, gitignored JSON, Node only.
 *   - postgres: the `accounts` table (0003). `Account.id -> id`,
 *     `Account.email -> email` (normalized before insert),
 *     `Account.createdAt -> created_at`. No RLS policies on the table: only
 *     the service role reads it, from server code.
 * Every function returns a Promise in both backends.
 */

const BACKEND = selectDataBackend();

export interface StoreRoot {
  accountsRoot: string;
}

export function defaultAccountsRoot(): StoreRoot {
  return { accountsRoot: process.env.NORTHLIGHT_ACCOUNTS_DIR ?? join(process.cwd(), "data/accounts") };
}

export interface Account {
  id: string;
  email: string;
  createdAt: string;
}

/**
 * The one email normalization (trim, then lowercase), re-exported so an
 * account id and a suppression key are computed by the same function. There
 * is no second implementation here on purpose.
 */
export { normalizeEmail };

export function accountIdForEmail(email: string): string {
  const hash = createHash("sha256").update(normalizeEmail(email)).digest("hex").slice(0, 24);
  return `acct_${hash}`;
}

function file(id: string, root: StoreRoot): string {
  return join(root.accountsRoot, `${id}.json`);
}

function readFile(id: string, root: StoreRoot): Account | null {
  const f = file(id, root);
  if (!existsSync(f)) return null;
  return JSON.parse(readFileSync(f, "utf8")) as Account;
}

export async function findAccountByEmail(email: string, root: StoreRoot = defaultAccountsRoot()): Promise<Account | null> {
  // Files: by recomputing the id, the only id that backend ever writes.
  // Postgres: by the email column (unique, `accounts_email_idx`), because a
  // row there can carry an id that is not `accountIdForEmail` (a legacy or
  // manual claim, issue #102), and the email is what identifies it.
  if (BACKEND === "files") return readFile(accountIdForEmail(email), root);
  const row = await storeDb().accounts.getByEmail(normalizeEmail(email));
  return row ? { id: row.id, email: row.email, createdAt: row.createdAt } : null;
}

export async function getOrCreateAccount(email: string, root: StoreRoot = defaultAccountsRoot()): Promise<Account> {
  const account: Account = {
    id: accountIdForEmail(email),
    email: normalizeEmail(email),
    createdAt: new Date().toISOString(),
  };

  if (BACKEND === "postgres") {
    // The existing row for this email wins, whatever its id: inserting the
    // derived id beside it would break `accounts_email_idx` (issue #102).
    const existing = await findAccountByEmail(account.email, root);
    if (existing) return existing;
    try {
      // Idempotent by id: a second call returns the row the first one wrote.
      const result = await storeDb().accounts.insert(account);
      return { id: result.account.id, email: result.account.email, createdAt: result.account.createdAt };
    } catch (err) {
      // A concurrent insert of this email under another id landed between the
      // read and the insert: that row is the account.
      if (isDbError(err) && err.kind === "conflict" && err.constraint === "accounts_email_idx") {
        const raced = await findAccountByEmail(account.email, root);
        if (raced) return raced;
      }
      throw err;
    }
  }

  const existing = readFile(account.id, root);
  if (existing) return existing;
  mkdirSync(root.accountsRoot, { recursive: true });
  writeFileSync(file(account.id, root), JSON.stringify(account, null, 2), "utf8");
  return account;
}

export async function findAccountById(id: string, root: StoreRoot = defaultAccountsRoot()): Promise<Account | null> {
  if (BACKEND === "files") return readFile(id, root);
  const row = await storeDb().accounts.getById(id);
  return row ? { id: row.id, email: row.email, createdAt: row.createdAt } : null;
}

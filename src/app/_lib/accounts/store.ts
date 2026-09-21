import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Accounts, email-keyed. `data/accounts/<id>.json`. Phase 1 has no database,
 * same posture as every other store in this sprint: gitignored JSON, read and
 * written only from Node. No passwords, no external auth service, per the
 * sprint contract; the account row exists only to give a subscription record
 * something stable to point at across magic-link sign-ins.
 *
 * The id is deterministic from the normalized email
 * (`sha256(email)` truncated, not reversible in practice but not treated as a
 * secret either), so `getOrCreateAccount` is naturally idempotent with no
 * separate email index file to keep in sync.
 */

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

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function accountIdForEmail(email: string): string {
  const hash = createHash("sha256").update(normalizeEmail(email)).digest("hex").slice(0, 24);
  return `acct_${hash}`;
}

function file(id: string, root: StoreRoot): string {
  return join(root.accountsRoot, `${id}.json`);
}

export function findAccountByEmail(email: string, root: StoreRoot = defaultAccountsRoot()): Account | null {
  const id = accountIdForEmail(email);
  const f = file(id, root);
  if (!existsSync(f)) return null;
  return JSON.parse(readFileSync(f, "utf8")) as Account;
}

export function getOrCreateAccount(email: string, root: StoreRoot = defaultAccountsRoot()): Account {
  const existing = findAccountByEmail(email, root);
  if (existing) return existing;

  const account: Account = {
    id: accountIdForEmail(email),
    email: normalizeEmail(email),
    createdAt: new Date().toISOString(),
  };
  mkdirSync(root.accountsRoot, { recursive: true });
  writeFileSync(file(account.id, root), JSON.stringify(account, null, 2), "utf8");
  return account;
}

export function findAccountById(id: string, root: StoreRoot = defaultAccountsRoot()): Account | null {
  const f = file(id, root);
  if (!existsSync(f)) return null;
  return JSON.parse(readFileSync(f, "utf8")) as Account;
}

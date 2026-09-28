import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";

/**
 * Account sign-in sessions. The cookie carries only a random session id; the
 * session's content (which account, which tenant it was attached to at
 * sign-in) lives server side, so a cookie value is useless without a matching
 * record.
 *
 * Every function returns a Promise in both backends. `readSession` in
 * particular: an unawaited `readSession(id)` is a Promise, and a Promise is
 * truthy, so a caller that forgets the `await` reads every visitor as signed
 * in. The no-misused-promises guard (`../store-await.test.ts`) exists for that
 * line.
 *
 * Backends (ADR-0017; `DATA_BACKEND` is read once, at module load; `root` is
 * the files backend's configuration and is ignored in postgres mode):
 *   - files: `data/accounts/sessions/<id>.json`. MULTI-INSTANCE WARNING: a
 *     session created on one instance is invisible to another; the files
 *     backend refuses to load on Vercel for that reason.
 *   - postgres: `account_sessions` (0003). `id -> id`, `accountId ->
 *     account_id`, `email -> email`, `slug -> tenant_slug`, `createdAt ->
 *     created_at`, `expiresAt -> expires_at`. The account and the tenant must
 *     exist first (foreign keys). Sign-out moves `expires_at` to now rather
 *     than deleting. The db provider's only deletes are deleteExpired-style
 *     sweeps of expired rows, two of them (ADR-0017 decision 3 as amended
 *     2026-09-24): this store's expired-session sweep, run when a new session
 *     is created, and the ops sign-in gate state's (INV-28 clause 5).
 * The cookie contract (name, httpOnly, sameSite=lax) is the same in both.
 */

const BACKEND = selectDataBackend();

export const ACCOUNT_SESSION_COOKIE = "nl_account_session";
export const ACCOUNT_SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

export interface StoreRoot {
  sessionsRoot: string;
}

export function defaultSessionsRoot(): StoreRoot {
  return {
    sessionsRoot: process.env.NORTHLIGHT_SESSIONS_DIR ?? join(process.cwd(), "data/accounts/sessions"),
  };
}

export interface AccountSession {
  id: string;
  accountId: string;
  email: string;
  /** The tenant this session was attached to at sign-in. One owner, one
   * tenant, for this sprint's scope; a future multi-tenant account picks a
   * tenant per request instead of carrying one in the session. */
  slug: string;
  createdAt: string;
  expiresAt: string;
}

/**
 * The shape every session id this module mints has: `crypto.randomUUID()`,
 * lowercase. The cookie is attacker controlled, and in files mode its value is
 * joined into a file path, so a value of any other shape (`../`, a slash, a
 * NUL, an overlong string) is refused before any path is built or any row is
 * queried. Security review 2026-09-28, L6.
 */
export const SESSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isSessionId(value: unknown): value is string {
  return typeof value === "string" && SESSION_ID_PATTERN.test(value);
}

function file(id: string, root: StoreRoot): string {
  if (!isSessionId(id)) throw new Error("refusing a session path for a malformed session id");
  return join(root.sessionsRoot, `${id}.json`);
}

export async function createSession(
  args: { accountId: string; email: string; slug: string },
  opts: { ttlSeconds?: number; now?: Date; root?: StoreRoot } = {},
): Promise<AccountSession> {
  const now = opts.now ?? new Date();
  const ttl = opts.ttlSeconds ?? ACCOUNT_SESSION_MAX_AGE_SECONDS;
  const session: AccountSession = {
    id: crypto.randomUUID(),
    accountId: args.accountId,
    email: args.email,
    slug: args.slug,
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + ttl * 1000).toISOString(),
  };

  if (BACKEND === "postgres") {
    const db = storeDb();
    // The sweep rides on sign-in, which is rare, rather than on every read.
    await db.sessions.deleteExpired(new Date());
    await db.sessions.insert(session);
    return session;
  }

  const root = opts.root ?? defaultSessionsRoot();
  mkdirSync(root.sessionsRoot, { recursive: true });
  writeFileSync(file(session.id, root), JSON.stringify(session, null, 2), "utf8");
  return session;
}

/** Resolves to null for a missing or expired session. In files mode an
 * expired session's file is removed on read, so it cannot be found twice; in
 * postgres mode an expired row simply stops reading as live. */
export async function readSession(id: string, root: StoreRoot = defaultSessionsRoot()): Promise<AccountSession | null> {
  if (!isSessionId(id)) return null;
  if (BACKEND === "postgres") {
    const row = await storeDb().sessions.getLive(id, new Date());
    return row
      ? { id: row.id, accountId: row.accountId, email: row.email, slug: row.slug, createdAt: row.createdAt, expiresAt: row.expiresAt }
      : null;
  }

  const f = file(id, root);
  if (!existsSync(f)) return null;
  const session = JSON.parse(readFileSync(f, "utf8")) as AccountSession;
  if (new Date(session.expiresAt).getTime() <= Date.now()) {
    rmSync(f, { force: true });
    return null;
  }
  return session;
}

/** Sign out. */
export async function destroySession(id: string, root: StoreRoot = defaultSessionsRoot()): Promise<void> {
  if (!isSessionId(id)) return;
  if (BACKEND === "postgres") {
    await storeDb().sessions.expire(id, new Date());
    return;
  }
  rmSync(file(id, root), { force: true });
}

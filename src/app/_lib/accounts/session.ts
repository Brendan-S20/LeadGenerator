import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Account sign-in sessions. `data/accounts/sessions/<id>.json`. The cookie
 * carries only a random session id; the session's actual content (which
 * account, which tenant it was attached to at sign-in) lives server side, so
 * a stolen cookie value is useless without a matching file on this instance.
 *
 * MULTI-INSTANCE WARNING, same posture as every Phase 1 file store in this
 * sprint: a session created on one instance is invisible to another. Phase 2
 * replaces this with a `sessions` table, and the cookie contract (name,
 * httpOnly, sameSite=lax) does not change when that happens.
 */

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

function file(id: string, root: StoreRoot): string {
  return join(root.sessionsRoot, `${id}.json`);
}

export function createSession(
  args: { accountId: string; email: string; slug: string },
  opts: { ttlSeconds?: number; now?: Date; root?: StoreRoot } = {},
): AccountSession {
  const root = opts.root ?? defaultSessionsRoot();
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
  mkdirSync(root.sessionsRoot, { recursive: true });
  writeFileSync(file(session.id, root), JSON.stringify(session, null, 2), "utf8");
  return session;
}

/** Returns null for a missing or expired session. An expired session's file
 * is removed on read, so it cannot be found twice. */
export function readSession(id: string, root: StoreRoot = defaultSessionsRoot()): AccountSession | null {
  const f = file(id, root);
  if (!existsSync(f)) return null;
  const session = JSON.parse(readFileSync(f, "utf8")) as AccountSession;
  if (new Date(session.expiresAt).getTime() <= Date.now()) {
    rmSync(f, { force: true });
    return null;
  }
  return session;
}

export function destroySession(id: string, root: StoreRoot = defaultSessionsRoot()): void {
  rmSync(file(id, root), { force: true });
}

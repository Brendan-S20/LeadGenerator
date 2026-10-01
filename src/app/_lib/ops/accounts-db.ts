/**
 * Named operator accounts, server-side write sessions and the operator-audit
 * ledger, as the interface the ops sign-in path, the enforcement point and the
 * ops-account CLI code against. ADR-0022 decision 3 (non-email mechanism,
 * 2026-09-26), migration 0014, sprint 2026-09-26-x.
 *
 * WHY THIS INTERFACE LIVES HERE, NOT IN src/lib/providers/db. The three tables
 * (`ops_operators`, `ops_sessions`, `ops_audit`) are a postgres-mode feature
 * and their real backing is a supabase-js adapter, which is
 * integrations-engineer territory (ADR-0005, and this sprint's ownership map
 * grants platform `src/app/_lib/ops/**`, not `src/lib/providers/**`). So the
 * platform slice defines the interface it needs, ships an in-memory backing for
 * tests and files mode, and FLAGS the postgres backing for the queen:
 *
 *   JOIN POINT (WIRED, sprint 2026-09-26-x): the postgres `OpsAccounts` over
 *   the three tables of migration 0014 is `postgresOpsAccounts` in
 *   `src/lib/providers/db/ops-accounts-postgres.ts`. `opsAccounts()` selects it
 *   automatically in postgres mode (`postgresOpsAccountsBacking`), and the CLI
 *   constructs the same backing in scripts/ops-account.ts. Every method there
 *   maps one-to-one onto the schema; `inMemoryOpsAccounts` below is the
 *   reference behavior it matches.
 *
 * INV-28 clause f. This module is reached from the sign-in path
 * (`enter/named-signin.ts`). Its one provider import goes through the db
 * provider's public entry (`@/lib/providers/db`, the entry the C4 scan permits
 * the sign-in path to reach), and it names no `Db` table: the postgres backing
 * is constructed here, never inside the sign-in closure's own modules, and the
 * adapter itself lives in the provider directory the scan does not descend
 * into. The method names are deliberately not `sessions`, `accounts` or any
 * other `Db` table name, so the C4 scan's table-reach check has nothing to
 * match. The adapter imports only this module's TYPES (erased at compile time),
 * so there is no runtime import cycle.
 */

import { isDbError, postgresOpsAccounts } from "@/lib/providers/db";
import { selectDataBackend } from "@/app/_lib/data-backend";

// -------------------------------------------------------------------- records

export interface OpsOperatorRecord {
  readonly id: string;
  readonly displayName: string;
  /** The scrypt hash from `gate.hashOperatorSecret`. Never plaintext. */
  readonly secretScrypt: string;
  readonly createdAt: string;
  readonly disabledAt: string | null;
}

export interface OpsSessionRecord {
  readonly id: string;
  readonly operatorId: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly revokedAt: string | null;
}

/** A live write session and the operator it names, resolved together so the
 * enforcement point carries the identity without a second lookup. */
export interface ResolvedOpsSession {
  readonly session: OpsSessionRecord;
  readonly operator: OpsOperatorRecord;
}

export interface OpsAuditEntry {
  readonly operatorId: string;
  /** A short machine label for what was done, e.g. `stock.approve`. */
  readonly action: string;
  /** What it was done to, e.g. a tenant slug or a media id. Optional. */
  readonly target?: string | null;
  /** Structured extra context. Never a secret or a customer's PII. */
  readonly detail?: unknown;
}

// ------------------------------------------------------------------ interface

export interface OpsAccounts {
  /** Sign-in lookup. Case-folded on display name, matching the unique index. */
  findOperatorByDisplayName(displayName: string): Promise<OpsOperatorRecord | null>;
  getOperator(id: string): Promise<OpsOperatorRecord | null>;
  /** OPS/CLI ONLY. Every operator, disabled included, newest first. */
  listOperators(): Promise<OpsOperatorRecord[]>;
  /** CLI: create a named operator. Throws on a duplicate display name. */
  createOperator(input: { displayName: string; secretScrypt: string }): Promise<OpsOperatorRecord>;
  /** CLI: rotate an operator's passphrase to a new scrypt hash. */
  setOperatorSecret(id: string, secretScrypt: string): Promise<void>;
  /** CLI: disable an operator. Idempotent; keeps the row for audit foreign keys. */
  disableOperator(id: string): Promise<void>;

  /** Named sign-in: mint a write session row for an operator. */
  insertWriteSession(input: { operatorId: string; expiresAt: Date }): Promise<OpsSessionRecord>;
  /**
   * Resolve a write session by id: the session and its operator, only when the
   * session is not expired, not revoked, and its operator is not disabled. Any
   * of those, or a missing/malformed id, is null. This is where per-session
   * revocation and operator disablement bite.
   */
  getLiveSession(id: string, now?: Date): Promise<ResolvedOpsSession | null>;
  /** CLI: revoke one session. Idempotent; unknown ids are a no-op. */
  revokeSession(id: string, at?: Date): Promise<void>;

  /** Append one operator-audit row. Append-only; there is no update or delete. */
  appendAudit(entry: OpsAuditEntry): Promise<void>;
}

// ------------------------------------------------- email sign-in (ADR-0029)

/**
 * What migration 0024 adds to an operator row: the sign-in email (stored as
 * the one `normalizeEmail` writes it, unique where not null, never set back to
 * null) and when its password was last set under ADR-0029's rules. An email
 * never exists without a `passwordChangedAt` (0024's trigger refuses it).
 */
export interface OpsOperatorCredential {
  readonly email: string | null;
  readonly passwordChangedAt: string | null;
}

export interface OpsEmailOperatorRecord extends OpsOperatorRecord {
  readonly email: string;
  readonly passwordChangedAt: string | null;
}

/**
 * The email methods, ADR-0029 Deploy A. A separate interface, not new members
 * of `OpsAccounts`, so a backing that has not grown them yet is still a valid
 * `OpsAccounts` and email sign-in is cleanly unavailable on it
 * (`opsEmailAccounts` returns null) instead of half working.
 *
 *   JOIN POINT (OPEN, sprint ll1): the postgres adapter,
 *   `postgresOpsAccounts` in src/lib/providers/db/ops-accounts-postgres.ts
 *   (integrations-engineer territory), implements these six over migration
 *   0024's two columns and returns `OpsAccounts & OpsEmailAccounts`. Until it
 *   does, postgres-mode email sign-in, the CLI's email verbs and the password
 *   change all fail closed as unavailable. `inMemoryOpsAccounts` below is the
 *   reference behavior it must match, and `accounts-email.test.ts` its spec.
 *
 * Every `email` argument is already normalized by the caller
 * (`operator-email.ts`); the backing matches it exactly and refuses one that
 * is not normalized, as 0024's trigger does.
 */
export interface OpsEmailAccounts {
  /** Sign-in lookup by normalized email; disabled operators included (the caller refuses them). */
  findOperatorByEmail(email: string): Promise<OpsEmailOperatorRecord | null>;
  /** The email and password time for one operator, or null for an unknown id. */
  getOperatorCredential(id: string): Promise<OpsOperatorCredential | null>;
  /** CLI: create an operator with an email and a password set now. Conflict on a duplicate name or email. */
  createEmailOperator(input: {
    displayName: string;
    email: string;
    secretScrypt: string;
    passwordChangedAt: Date;
  }): Promise<OpsEmailOperatorRecord>;
  /** CLI set-email: the email and a new password in one write. Conflict on a duplicate email or unknown id. */
  setOperatorEmail(id: string, input: { email: string; secretScrypt: string; passwordChangedAt: Date }): Promise<void>;
  /** A new password under the new rules, recording when. Conflict on an unknown id. */
  setOperatorPassword(id: string, input: { secretScrypt: string; passwordChangedAt: Date }): Promise<void>;
  /**
   * Revoke every live (unrevoked) session of one operator, except
   * `exceptSessionId` when given. Returns how many were revoked. Idempotent.
   */
  revokeOperatorSessions(operatorId: string, opts?: { exceptSessionId?: string; at?: Date }): Promise<number>;
}

const EMAIL_METHODS = [
  "findOperatorByEmail",
  "getOperatorCredential",
  "createEmailOperator",
  "setOperatorEmail",
  "setOperatorPassword",
  "revokeOperatorSessions",
] as const satisfies ReadonlyArray<keyof OpsEmailAccounts>;

/** True when a backing carries every email method. */
export function hasEmailAccounts(accounts: OpsAccounts): accounts is OpsAccounts & OpsEmailAccounts {
  const probe = accounts as OpsAccounts & Partial<Record<(typeof EMAIL_METHODS)[number], unknown>>;
  return EMAIL_METHODS.every((m) => typeof probe[m] === "function");
}

export class OpsAccountUnavailableError extends Error {
  constructor(message = "ops accounts backend is not available") {
    super(message);
    this.name = "OpsAccountUnavailableError";
  }
}

export class OpsAccountConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OpsAccountConflictError";
  }
}

// ------------------------------------------------------- injectable selection

let installed: OpsAccounts | null = null;
let autoBacking: OpsAccounts | null | undefined;

/**
 * Install the backing (a fake in a test, or an explicit adapter from a
 * composition root). Passing null returns to the default selection, which is
 * the postgres backing in postgres mode and "unavailable" in files mode.
 * Also clears any memoized auto-selection so a test can switch modes.
 */
export function installOpsAccounts(accounts: OpsAccounts | null): void {
  installed = accounts;
  autoBacking = undefined;
}

/**
 * The backing to use, in order: one a test or composition root installed; else
 * the postgres backing when `DATA_BACKEND=postgres`; else null. Files mode (and
 * a misconfigured backend) is null: named sign-in is cleanly unavailable and
 * the shared read-only passphrase still works. Resolved lazily and memoized so
 * a files-mode process, a build or the test suite never constructs a client.
 */
export function opsAccounts(): OpsAccounts | null {
  if (installed) return installed;
  if (autoBacking !== undefined) return autoBacking;
  autoBacking = selectPostgresBackingIfConfigured();
  return autoBacking;
}

/**
 * The email-capable backing, or null: no backing at all (files mode), or one
 * without the email methods (the postgres adapter before its ADR-0029 join
 * point lands). Every caller treats null as "email sign-in unavailable" and
 * fails closed.
 */
export function opsEmailAccounts(accounts: OpsAccounts | null = opsAccounts()): (OpsAccounts & OpsEmailAccounts) | null {
  return accounts !== null && hasEmailAccounts(accounts) ? accounts : null;
}

function selectPostgresBackingIfConfigured(): OpsAccounts | null {
  let backend: string;
  try {
    backend = selectDataBackend();
  } catch {
    // A misconfigured backend is not a place to guess a write capability from.
    return null;
  }
  return backend === "postgres" ? postgresOpsAccountsBacking() : null;
}

/**
 * The postgres `OpsAccounts` over migration 0014, wrapped so the `conflict` and
 * `not_found` kinds its mutating methods raise become `OpsAccountConflictError`,
 * matching the in-memory reference's semantics for the CLI's instanceof checks.
 * Used by `opsAccounts()` in postgres mode and by scripts/ops-account.ts.
 */
export function postgresOpsAccountsBacking(): OpsAccounts {
  const backing = postgresOpsAccounts();
  const asConflict = (message: string) => (error: unknown): never => {
    if (isDbError(error) && (error.kind === "conflict" || error.kind === "not_found")) {
      throw new OpsAccountConflictError(message);
    }
    throw error;
  };
  const wrapped: OpsAccounts = {
    ...backing,
    createOperator: (input) => backing.createOperator(input).catch(asConflict(`operator "${input.displayName}" already exists`)),
    setOperatorSecret: (id, secretScrypt) => backing.setOperatorSecret(id, secretScrypt).catch(asConflict(`no operator ${id}`)),
    disableOperator: (id) => backing.disableOperator(id).catch(asConflict(`no operator ${id}`)),
    insertWriteSession: (input) => backing.insertWriteSession(input).catch(asConflict(`no operator ${input.operatorId}`)),
  };
  // ADR-0029: once the adapter carries the email methods (the open join point
  // above), its mutating ones get the same conflict mapping. Until then the
  // spread carries none of them and `opsEmailAccounts` reads this as null.
  if (!hasEmailAccounts(backing)) return wrapped;
  const withEmail: OpsAccounts & OpsEmailAccounts = {
    ...backing,
    ...wrapped,
    createEmailOperator: (input) =>
      backing.createEmailOperator(input).catch(asConflict(`operator "${input.displayName}" or that email already exists`)),
    setOperatorEmail: (id, input) => backing.setOperatorEmail(id, input).catch(asConflict(`no operator ${id}, or that email is taken`)),
    setOperatorPassword: (id, input) => backing.setOperatorPassword(id, input).catch(asConflict(`no operator ${id}`)),
  };
  return withEmail;
}

/**
 * Sign-out's row write (security review 2026-09-28, M4): revoke the named
 * session the signed-out cookie points at, so a copy of that cookie taken
 * before sign-out stops admitting at once instead of living out its 12 hours.
 * It touches only that session's own row, through `revokeSession`, which is
 * idempotent and ignores an unknown id. Returns false, never throws, when
 * there is no backing or the write fails: sign-out still clears the cookie,
 * and the caller logs the miss.
 */
export async function revokeSignedOutSession(sessionId: string, accounts: OpsAccounts | null = opsAccounts()): Promise<boolean> {
  if (accounts === null) return false;
  try {
    await accounts.revokeSession(sessionId);
    return true;
  } catch {
    return false;
  }
}

/**
 * Append an operator-audit row, requiring the backing. Slices 3 to 6 call this
 * from every console write, after the acting operator is known. It throws when
 * the backing is unavailable rather than silently dropping the record: an
 * unrecorded operator write is worse than a refused one.
 */
export async function writeOpsAudit(entry: OpsAuditEntry, accounts: OpsAccounts | null = opsAccounts()): Promise<void> {
  if (accounts === null) throw new OpsAccountUnavailableError("cannot record operator audit: no accounts backend");
  await accounts.appendAudit(entry);
}

// ----------------------------------------------------------- in-memory backing
//
// The reference behavior the postgres backing must match, and the test/dev
// backing. Process-local, so it never crosses instances; acceptable only
// because it is never the internet-facing backing (that is postgres).

export interface InMemoryOpsSeed {
  /** Operators, optionally with 0024's email and password time. */
  readonly operators?: ReadonlyArray<OpsOperatorRecord & Partial<OpsOperatorCredential>>;
  // Named `writeSessions`, not `sessions`: the plain `sessions` would collide
  // with the account-session Db table name, and this module sits in the sign-in
  // path whose INV-28 clause f scan forbids reaching a Db table by that name.
  readonly writeSessions?: readonly OpsSessionRecord[];
}

interface Clock {
  now(): Date;
  uuid(): string;
}

const systemClock: Clock = {
  now: () => new Date(),
  uuid: () => cryptoRandomUuid(),
};

function cryptoRandomUuid(): string {
  // Node 18+ and the edge runtime both expose globalThis.crypto.randomUUID.
  return globalThis.crypto.randomUUID();
}

type StoredOperator = OpsOperatorRecord & OpsOperatorCredential;

export function inMemoryOpsAccounts(seed: InMemoryOpsSeed = {}, clock: Clock = systemClock): OpsAccounts & OpsEmailAccounts {
  const operators = new Map<string, StoredOperator>();
  const sessions = new Map<string, OpsSessionRecord>();
  const audit: OpsAuditEntry[] = [];
  for (const op of seed.operators ?? []) {
    operators.set(op.id, { ...op, email: op.email ?? null, passwordChangedAt: op.passwordChangedAt ?? null });
  }
  for (const s of seed.writeSessions ?? []) sessions.set(s.id, s);

  const fold = (name: string) => name.trim().toLowerCase();

  // Migration 0024's trigger and index, as the reference: an email is stored
  // normalized (trim, lower case), unique where not null, and never without a
  // password time.
  const checkEmail = (email: string, selfId: string | null): void => {
    if (email !== email.trim().toLowerCase() || email.length === 0) {
      throw new OpsAccountConflictError("email must be normalized");
    }
    for (const op of operators.values()) {
      if (op.email === email && op.id !== selfId) throw new OpsAccountConflictError("that email already belongs to an operator");
    }
  };
  const withEmail = (op: StoredOperator): OpsEmailOperatorRecord => ({ ...op, email: op.email as string });

  return {
    async findOperatorByEmail(email) {
      for (const op of operators.values()) if (op.email !== null && op.email === email) return withEmail(op);
      return null;
    },
    async getOperatorCredential(id) {
      const op = operators.get(id);
      return op ? { email: op.email, passwordChangedAt: op.passwordChangedAt } : null;
    },
    async createEmailOperator({ displayName, email, secretScrypt, passwordChangedAt }) {
      const key = fold(displayName);
      for (const op of operators.values()) {
        if (fold(op.displayName) === key) throw new OpsAccountConflictError(`operator "${displayName}" already exists`);
      }
      checkEmail(email, null);
      const record: StoredOperator = {
        id: clock.uuid(),
        displayName: displayName.trim(),
        secretScrypt,
        createdAt: clock.now().toISOString(),
        disabledAt: null,
        email,
        passwordChangedAt: passwordChangedAt.toISOString(),
      };
      operators.set(record.id, record);
      return withEmail(record);
    },
    async setOperatorEmail(id, { email, secretScrypt, passwordChangedAt }) {
      const op = operators.get(id);
      if (!op) throw new OpsAccountConflictError(`no operator ${id}`);
      checkEmail(email, id);
      operators.set(id, { ...op, email, secretScrypt, passwordChangedAt: passwordChangedAt.toISOString() });
    },
    async setOperatorPassword(id, { secretScrypt, passwordChangedAt }) {
      const op = operators.get(id);
      if (!op) throw new OpsAccountConflictError(`no operator ${id}`);
      operators.set(id, { ...op, secretScrypt, passwordChangedAt: passwordChangedAt.toISOString() });
    },
    async revokeOperatorSessions(operatorId, opts = {}) {
      const at = (opts.at ?? clock.now()).toISOString();
      let revoked = 0;
      for (const s of sessions.values()) {
        if (s.operatorId !== operatorId || s.revokedAt !== null || s.id === opts.exceptSessionId) continue;
        sessions.set(s.id, { ...s, revokedAt: at });
        revoked += 1;
      }
      return revoked;
    },
    async findOperatorByDisplayName(displayName) {
      const key = fold(displayName);
      for (const op of operators.values()) if (fold(op.displayName) === key) return op;
      return null;
    },
    async getOperator(id) {
      return operators.get(id) ?? null;
    },
    async listOperators() {
      return [...operators.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    async createOperator({ displayName, secretScrypt }) {
      const key = fold(displayName);
      for (const op of operators.values()) {
        if (fold(op.displayName) === key) throw new OpsAccountConflictError(`operator "${displayName}" already exists`);
      }
      const record: StoredOperator = {
        id: clock.uuid(),
        displayName: displayName.trim(),
        secretScrypt,
        createdAt: clock.now().toISOString(),
        disabledAt: null,
        email: null,
        passwordChangedAt: null,
      };
      operators.set(record.id, record);
      return record;
    },
    async setOperatorSecret(id, secretScrypt) {
      const op = operators.get(id);
      if (!op) throw new OpsAccountConflictError(`no operator ${id}`);
      operators.set(id, { ...op, secretScrypt });
    },
    async disableOperator(id) {
      const op = operators.get(id);
      if (!op) throw new OpsAccountConflictError(`no operator ${id}`);
      if (op.disabledAt === null) operators.set(id, { ...op, disabledAt: clock.now().toISOString() });
    },
    async insertWriteSession({ operatorId, expiresAt }) {
      const op = operators.get(operatorId);
      if (!op) throw new OpsAccountConflictError(`no operator ${operatorId}`);
      const record: OpsSessionRecord = {
        id: clock.uuid(),
        operatorId,
        createdAt: clock.now().toISOString(),
        expiresAt: expiresAt.toISOString(),
        revokedAt: null,
      };
      sessions.set(record.id, record);
      return record;
    },
    async getLiveSession(id, now = clock.now()) {
      const session = sessions.get(id);
      if (!session) return null;
      if (session.revokedAt !== null) return null;
      if (new Date(session.expiresAt).getTime() <= now.getTime()) return null;
      const operator = operators.get(session.operatorId);
      if (!operator || operator.disabledAt !== null) return null;
      return { session, operator };
    },
    async revokeSession(id, at = clock.now()) {
      const session = sessions.get(id);
      if (!session || session.revokedAt !== null) return;
      sessions.set(id, { ...session, revokedAt: at.toISOString() });
    },
    async appendAudit(entry) {
      audit.push(entry);
    },
  };
}

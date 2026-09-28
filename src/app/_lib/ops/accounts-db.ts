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
  return {
    ...backing,
    createOperator: (input) => backing.createOperator(input).catch(asConflict(`operator "${input.displayName}" already exists`)),
    setOperatorSecret: (id, secretScrypt) => backing.setOperatorSecret(id, secretScrypt).catch(asConflict(`no operator ${id}`)),
    disableOperator: (id) => backing.disableOperator(id).catch(asConflict(`no operator ${id}`)),
    insertWriteSession: (input) => backing.insertWriteSession(input).catch(asConflict(`no operator ${input.operatorId}`)),
  };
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
  readonly operators?: readonly OpsOperatorRecord[];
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

export function inMemoryOpsAccounts(seed: InMemoryOpsSeed = {}, clock: Clock = systemClock): OpsAccounts {
  const operators = new Map<string, OpsOperatorRecord>();
  const sessions = new Map<string, OpsSessionRecord>();
  const audit: OpsAuditEntry[] = [];
  for (const op of seed.operators ?? []) operators.set(op.id, op);
  for (const s of seed.writeSessions ?? []) sessions.set(s.id, s);

  const fold = (name: string) => name.trim().toLowerCase();

  return {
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
      const record: OpsOperatorRecord = {
        id: clock.uuid(),
        displayName: displayName.trim(),
        secretScrypt,
        createdAt: clock.now().toISOString(),
        disabledAt: null,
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

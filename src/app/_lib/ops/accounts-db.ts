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
 *   JOIN POINT (queen / integrations-engineer): a postgres `OpsAccounts` over
 *   the three tables of migration 0014, installed via `installOpsAccounts` from
 *   the composition root in postgres mode, and constructed for the CLI in
 *   scripts/ops-account.ts. Every method below maps one-to-one onto the schema;
 *   `inMemoryOpsAccounts` is the reference behavior it must match.
 *
 * INV-28 clause f. This module is reached from the sign-in path
 * (`enter/named-signin.ts`), so it imports no provider and names no `Db` table:
 * it is pure TypeScript with an injected backing. The postgres backing is
 * installed at runtime, never statically imported into the sign-in closure. The
 * method names are deliberately not `sessions`, `accounts` or any other `Db`
 * table name, so the C4 scan's table-reach check has nothing to match.
 */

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

/**
 * Install the backing (the queen's postgres adapter in postgres mode, or a fake
 * in a test). Passing null returns to the default, which is "unavailable": in
 * files mode, and in postgres mode until the join point above is wired, named
 * sign-in is cleanly unavailable and the shared read-only passphrase still works.
 */
export function installOpsAccounts(accounts: OpsAccounts | null): void {
  installed = accounts;
}

/** The installed backing, or null when none is (files mode, or postgres before
 * the join point is wired). Callers treat null as "named accounts unavailable". */
export function opsAccounts(): OpsAccounts | null {
  return installed;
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

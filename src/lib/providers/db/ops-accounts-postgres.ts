/**
 * The live backing for named operator accounts, write sessions and the
 * operator-audit ledger: PostgREST through supabase-js, service role, over
 * migration 0014's three tables (`ops_operators`, `ops_sessions`,
 * `ops_audit`). ADR-0022 decision 3, sprint 2026-09-26-x.
 *
 * WHY IT LIVES HERE. The `OpsAccounts` interface and its in-memory reference
 * are app territory (src/app/_lib/ops/accounts-db.ts), deliberately pure so
 * the sign-in path's INV-28 clause f scan has no provider or Db table to
 * match. The real backing is a supabase-js adapter, which is
 * integrations-engineer territory (ADR-0005), so it lives here and is handed
 * back to the app through `installOpsAccounts`. This adapter imports only the
 * interface's TYPES from the app module (erased at compile time), so there is
 * no runtime edge from a provider to app and no import cycle: the app's
 * `accounts-db.ts` may import this factory as a value without one.
 *
 * These tables are NOT part of the `Db` interface, on purpose: were they `Db`
 * tables, the sign-in path's clause f scan would forbid the sign-in path from
 * reaching them, and the sign-in path is exactly what must reach them (through
 * the injected backing, never through `Db`). So this is a standalone factory
 * with its own client, logging, error mapping and row parsing, in the shape of
 * `postgresDb`.
 *
 * ERROR SHAPE. Every failure leaves this adapter as a `DbError` (the
 * provider's one error type, ADR-0005), never a vendor error and never a row
 * value. The app wrapper in `accounts-db.ts` translates the `conflict` and
 * `not_found` kinds the mutating methods raise into the app's
 * `OpsAccountConflictError`, so the interface's not_found/conflict semantics
 * match the in-memory reference exactly.
 *
 * WRITE AUTHORIZATION (ratified clause 5, docs/03 INV-28). Write capability is
 * a property of the `ops_sessions` row, never a cookie claim. `getLiveSession`
 * fails closed: a revoked, expired or disabled-operator session returns null,
 * so a signed cookie whose row no longer authorizes a write resolves to
 * nothing.
 *
 * EMAIL SIGN-IN (ADR-0029 Deploy A, migration 0024). The six
 * `OpsEmailAccounts` methods read and write 0024's two columns (`email`,
 * `password_changed_at`) and nothing else does: every 0014 method above keeps
 * `OPERATOR_COLS`, which names neither, so on a database without 0024 the
 * whole of `OpsAccounts` still works and only the six email methods fail.
 *
 * Proven against a live scratch cluster in `ops-accounts.pg.test.ts` and
 * `ops-email.pg.test.ts` (which also runs every 0014 method with 0024 reversed).
 */

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { createDbClient, type DbClient, type DbClientOptions } from "./client";
import { DbError, fromPostgrest, type UpstreamError } from "./errors";
import { defaultDbLogger, type DbLogger } from "./log";
import { isUuid } from "./rules";
import type {
  OpsAccounts,
  OpsAuditEntry,
  OpsEmailAccounts,
  OpsEmailOperatorRecord,
  OpsOperatorCredential,
  OpsOperatorRecord,
  OpsSessionRecord,
  ResolvedOpsSession,
} from "@/app/_lib/ops/accounts-db";
import type { LedgerRow, LifecycleLedger } from "@/app/_lib/ops/customer-write";

export const OPS_OPERATORS_TABLE = "ops_operators";
export const OPS_SESSIONS_TABLE = "ops_sessions";
export const OPS_AUDIT_TABLE = "ops_audit";

export interface PostgresOpsAccountsOptions extends DbClientOptions {
  /** Injected in tests; built from the environment otherwise. */
  client?: DbClient;
  now?: () => Date;
}

// --------------------------------------------------------------- row shapes

const Timestamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");
const iso = (s: string) => new Date(s).toISOString();
const isoOrNull = (s: string | null) => (s === null ? null : iso(s));
const IdRow = z.object({ id: z.string() });

const OPERATOR_COLS = "id, display_name, secret_scrypt, created_at, disabled_at";

const OperatorRaw = z.object({
  id: z.string(),
  display_name: z.string(),
  secret_scrypt: z.string(),
  created_at: Timestamp,
  disabled_at: Timestamp.nullable(),
});

function toOperator(raw: z.infer<typeof OperatorRaw>): OpsOperatorRecord {
  return {
    id: raw.id,
    displayName: raw.display_name,
    secretScrypt: raw.secret_scrypt,
    createdAt: iso(raw.created_at),
    disabledAt: isoOrNull(raw.disabled_at),
  };
}

/**
 * 0024's columns. Named ONLY by the six email methods: no 0014 path selects
 * them, so nothing but email sign-in depends on 0024 being applied.
 */
const EMAIL_OPERATOR_COLS = `${OPERATOR_COLS}, email, password_changed_at`;
const CREDENTIAL_COLS = "email, password_changed_at";

const EmailOperatorRaw = OperatorRaw.extend({
  email: z.string().min(1),
  password_changed_at: Timestamp.nullable(),
});

const CredentialRaw = z.object({
  email: z.string().nullable(),
  password_changed_at: Timestamp.nullable(),
});

function toEmailOperator(raw: z.infer<typeof EmailOperatorRaw>): OpsEmailOperatorRecord {
  return { ...toOperator(raw), email: raw.email, passwordChangedAt: isoOrNull(raw.password_changed_at) };
}

/**
 * 0024's trigger rule for a stored email, checked before any request: exactly
 * what `normalizeEmail` writes (trimmed, lower case) and not empty. Stricter
 * than the trigger at the edges (JavaScript trims every whitespace, btrim only
 * spaces), never looser.
 */
const isNormalizedEmail = (email: unknown): email is string =>
  typeof email === "string" && email.length > 0 && email === email.trim().toLowerCase();

const validInstant = (value: unknown): value is Date => value instanceof Date && !Number.isNaN(value.getTime());

const SESSION_COLS = "id, operator_id, created_at, expires_at, revoked_at";

const SessionRaw = z.object({
  id: z.string(),
  operator_id: z.string(),
  created_at: Timestamp,
  expires_at: Timestamp,
  revoked_at: Timestamp.nullable(),
});

function toSession(raw: z.infer<typeof SessionRaw>): OpsSessionRecord {
  return {
    id: raw.id,
    operatorId: raw.operator_id,
    createdAt: iso(raw.created_at),
    expiresAt: iso(raw.expires_at),
    revokedAt: isoOrNull(raw.revoked_at),
  };
}

// ------------------------------------------------------------ the adapter

interface Result {
  data: unknown;
  error: UpstreamError | null;
  status: number;
  count?: number | null;
}

const fold = (name: string) => name.trim().toLowerCase();

/** The logging, error mapping and row parsing both factories here share, in the shape of `postgresDb`. */
function adapterHelpers(log: DbLogger) {
  async function run<T>(op: string, fn: () => Promise<T>): Promise<T> {
    const started = Date.now();
    try {
      const value = await fn();
      log({ event: "db.ok", op, ms: Date.now() - started });
      return value;
    } catch (raw) {
      const error = raw instanceof DbError ? raw : new DbError("malformed_response", op, {}, "unexpected adapter failure");
      log({
        event: "db.error",
        op,
        ms: Date.now() - started,
        errorKind: error.kind,
        ...(error.status !== null ? { status: error.status } : {}),
        ...(error.code !== null ? { code: error.code } : {}),
      });
      throw error;
    }
  }

  async function exec(op: string, query: PromiseLike<Result>): Promise<Result> {
    const result = await query;
    if (result.error) throw fromPostgrest(op, result.error, result.status);
    return result;
  }

  function parse<T>(op: string, schema: z.ZodType<T>, value: unknown): T {
    const parsed = schema.safeParse(value);
    if (parsed.success) return parsed.data;
    const path = parsed.error.issues[0]?.path.join(".") || "(root)";
    throw new DbError("malformed_response", op, {}, `Unexpected shape at ${path}.`);
  }

  async function rows<T>(op: string, schema: z.ZodType<T>, query: PromiseLike<Result>): Promise<T[]> {
    const { data } = await exec(op, query);
    return parse(op, z.array(schema), data ?? []);
  }

  async function one<T>(op: string, schema: z.ZodType<T>, query: PromiseLike<Result>): Promise<T | null> {
    const { data } = await exec(op, query);
    return data === null || data === undefined ? null : parse(op, schema, data);
  }

  return { run, exec, rows, one };
}

export function postgresOpsAccounts(options: PostgresOpsAccountsOptions = {}): OpsAccounts & OpsEmailAccounts {
  const client = options.client ?? createDbClient(options);
  const log: DbLogger = options.logger ?? defaultDbLogger;
  const now = options.now ?? (() => new Date());
  const { run, exec, rows, one } = adapterHelpers(log);

  async function operatorById(op: string, id: string): Promise<OpsOperatorRecord | null> {
    if (!isUuid(id)) return null;
    const raw = await one(op, OperatorRaw, client.from(OPS_OPERATORS_TABLE).select(OPERATOR_COLS).eq("id", id).maybeSingle());
    return raw ? toOperator(raw) : null;
  }

  /**
   * The email writes' refusals, in the reference's terms (the app wrapper maps
   * `conflict` and `not_found` to `OpsAccountConflictError`): a duplicate name
   * or email is 23505, already `conflict`; 0024's trigger raises 23514 for an
   * email rule the pre-check missed, which is the same refusal, so `conflict`.
   */
  async function emailWrite<T>(op: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof DbError && error.code === "23514") throw new DbError("conflict", op, { code: "23514" }, "The email is not normalized or has no password time.");
      throw error;
    }
  }

  return {
    // ------------------------------------------------ email sign-in (0024)

    findOperatorByEmail: (email) =>
      run("opsAccounts.findOperatorByEmail", async () => {
        // A stored email is always normalized, so one that is not matches
        // nothing; no request is sent for it.
        if (!isNormalizedEmail(email)) return null;
        const raw = await one(
          "opsAccounts.findOperatorByEmail",
          EmailOperatorRaw,
          client.from(OPS_OPERATORS_TABLE).select(EMAIL_OPERATOR_COLS).eq("email", email).maybeSingle(),
        );
        return raw ? toEmailOperator(raw) : null;
      }),

    getOperatorCredential: (id) =>
      run("opsAccounts.getOperatorCredential", async () => {
        if (!isUuid(id)) return null;
        const raw = await one(
          "opsAccounts.getOperatorCredential",
          CredentialRaw,
          client.from(OPS_OPERATORS_TABLE).select(CREDENTIAL_COLS).eq("id", id).maybeSingle(),
        );
        const credential: OpsOperatorCredential | null = raw ? { email: raw.email, passwordChangedAt: isoOrNull(raw.password_changed_at) } : null;
        return credential;
      }),

    createEmailOperator: ({ displayName, email, secretScrypt, passwordChangedAt }) =>
      run("opsAccounts.createEmailOperator", () => {
        const op = "opsAccounts.createEmailOperator";
        return emailWrite(op, async () => {
          if (!isNormalizedEmail(email)) throw new DbError("conflict", op, {}, "The email must be normalized.");
          if (!validInstant(passwordChangedAt)) throw new DbError("invalid_request", op, {}, "passwordChangedAt is not a valid instant.");
          const inserted = await rows(
            op,
            EmailOperatorRaw,
            client
              .from(OPS_OPERATORS_TABLE)
              .insert({
                id: randomUUID(),
                display_name: displayName.trim(),
                secret_scrypt: secretScrypt,
                email,
                password_changed_at: passwordChangedAt.toISOString(),
              })
              .select(EMAIL_OPERATOR_COLS),
          );
          const row = inserted[0];
          if (!row) throw new DbError("malformed_response", op, {}, "Inserted operator row was not returned.");
          return toEmailOperator(row);
        });
      }),

    setOperatorEmail: (id, { email, secretScrypt, passwordChangedAt }) =>
      run("opsAccounts.setOperatorEmail", () => {
        const op = "opsAccounts.setOperatorEmail";
        return emailWrite(op, async () => {
          if (!isUuid(id)) throw new DbError("not_found", op, {}, "No operator for that id.");
          if (!isNormalizedEmail(email)) throw new DbError("conflict", op, {}, "The email must be normalized.");
          if (!validInstant(passwordChangedAt)) throw new DbError("invalid_request", op, {}, "passwordChangedAt is not a valid instant.");
          // The email and the new password in one update, as 0024's trigger
          // requires (an email never stands without its password time).
          const updated = await rows(
            op,
            IdRow,
            client
              .from(OPS_OPERATORS_TABLE)
              .update({ email, secret_scrypt: secretScrypt, password_changed_at: passwordChangedAt.toISOString() })
              .eq("id", id)
              .select("id"),
          );
          if (!updated[0]) throw new DbError("not_found", op, {}, "No operator for that id.");
        });
      }),

    setOperatorPassword: (id, { secretScrypt, passwordChangedAt }) =>
      run("opsAccounts.setOperatorPassword", () => {
        const op = "opsAccounts.setOperatorPassword";
        return emailWrite(op, async () => {
          if (!isUuid(id)) throw new DbError("not_found", op, {}, "No operator for that id.");
          if (!validInstant(passwordChangedAt)) throw new DbError("invalid_request", op, {}, "passwordChangedAt is not a valid instant.");
          const updated = await rows(
            op,
            IdRow,
            client
              .from(OPS_OPERATORS_TABLE)
              .update({ secret_scrypt: secretScrypt, password_changed_at: passwordChangedAt.toISOString() })
              .eq("id", id)
              .select("id"),
          );
          if (!updated[0]) throw new DbError("not_found", op, {}, "No operator for that id.");
        });
      }),

    revokeOperatorSessions: (operatorId, opts = {}) =>
      run("opsAccounts.revokeOperatorSessions", async () => {
        const op = "opsAccounts.revokeOperatorSessions";
        // An unknown or malformed operator id revokes nothing, like the reference.
        if (!isUuid(operatorId)) return 0;
        const at = opts.at ?? now();
        if (!validInstant(at)) throw new DbError("invalid_request", op, {}, "at is not a valid instant.");
        // One update over every unrevoked session of this operator. An
        // exception id that is not a uuid names no session, so it filters
        // nothing (and is not sent, where Postgres would refuse it as 22P02).
        let query = client
          .from(OPS_SESSIONS_TABLE)
          .update({ revoked_at: at.toISOString() })
          .eq("operator_id", operatorId)
          .is("revoked_at", null);
        if (opts.exceptSessionId !== undefined && isUuid(opts.exceptSessionId)) query = query.neq("id", opts.exceptSessionId);
        const revoked = await rows(op, IdRow, query.select("id"));
        return revoked.length;
      }),

    // ------------------------------------------------------- 0014 methods

    findOperatorByDisplayName: (displayName) =>
      run("opsAccounts.findOperatorByDisplayName", async () => {
        const key = fold(displayName);
        if (key.length === 0) return null;
        // The table is tiny (a handful of operators) and sign-ins are rare, so
        // the case-folded lookup the unique index on lower(display_name)
        // guarantees at most one match for is done by reading and folding in
        // process, which avoids the wildcard ambiguity of a PostgREST ilike.
        const all = await rows(
          "opsAccounts.findOperatorByDisplayName",
          OperatorRaw,
          client.from(OPS_OPERATORS_TABLE).select(OPERATOR_COLS),
        );
        const match = all.find((raw) => fold(raw.display_name) === key);
        return match ? toOperator(match) : null;
      }),

    getOperator: (id) => run("opsAccounts.getOperator", () => operatorById("opsAccounts.getOperator", id)),

    listOperators: () =>
      run("opsAccounts.listOperators", async () => {
        const raws = await rows(
          "opsAccounts.listOperators",
          OperatorRaw,
          client.from(OPS_OPERATORS_TABLE).select(OPERATOR_COLS).order("created_at", { ascending: false }).order("id", { ascending: false }),
        );
        return raws.map(toOperator);
      }),

    createOperator: ({ displayName, secretScrypt }) =>
      run("opsAccounts.createOperator", async () => {
        const op = "opsAccounts.createOperator";
        // A client-chosen id, a plain insert: the unique index on
        // lower(display_name) raises 23505 for a duplicate, which maps to
        // `conflict`; the app wrapper turns that into OpsAccountConflictError.
        const inserted = await rows(
          op,
          OperatorRaw,
          client
            .from(OPS_OPERATORS_TABLE)
            .insert({ id: randomUUID(), display_name: displayName.trim(), secret_scrypt: secretScrypt })
            .select(OPERATOR_COLS),
        );
        const row = inserted[0];
        if (!row) throw new DbError("malformed_response", op, {}, "Inserted operator row was not returned.");
        return toOperator(row);
      }),

    setOperatorSecret: (id, secretScrypt) =>
      run("opsAccounts.setOperatorSecret", async () => {
        const op = "opsAccounts.setOperatorSecret";
        if (!isUuid(id)) throw new DbError("not_found", op, {}, "No operator for that id.");
        const updated = await rows(op, IdRow, client.from(OPS_OPERATORS_TABLE).update({ secret_scrypt: secretScrypt }).eq("id", id).select("id"));
        if (!updated[0]) throw new DbError("not_found", op, {}, "No operator for that id.");
      }),

    disableOperator: (id) =>
      run("opsAccounts.disableOperator", async () => {
        const op = "opsAccounts.disableOperator";
        // Match the reference: a missing operator is an error, an
        // already-disabled one is an idempotent no-op. The row is kept so the
        // audit ledger's foreign keys never dangle.
        const existing = await operatorById(op, id);
        if (!existing) throw new DbError("not_found", op, {}, "No operator for that id.");
        if (existing.disabledAt !== null) return;
        await exec(op, client.from(OPS_OPERATORS_TABLE).update({ disabled_at: now().toISOString() }).eq("id", id).is("disabled_at", null));
      }),

    insertWriteSession: ({ operatorId, expiresAt }) =>
      run("opsAccounts.insertWriteSession", async () => {
        const op = "opsAccounts.insertWriteSession";
        try {
          const inserted = await rows(
            op,
            SessionRaw,
            client
              .from(OPS_SESSIONS_TABLE)
              .insert({ id: randomUUID(), operator_id: operatorId, expires_at: expiresAt.toISOString() })
              .select(SESSION_COLS),
          );
          const row = inserted[0];
          if (!row) throw new DbError("malformed_response", op, {}, "Inserted session row was not returned.");
          return toSession(row);
        } catch (error) {
          // The operator_id foreign key (23503) means no such operator: the
          // reference raises a conflict for that, so map it to not_found, which
          // the app wrapper turns into OpsAccountConflictError.
          if (error instanceof DbError && error.code === "23503") throw new DbError("not_found", op, {}, "No operator for that id.");
          throw error;
        }
      }),

    getLiveSession: (id, at = now()) =>
      run("opsAccounts.getLiveSession", async () => {
        const op = "opsAccounts.getLiveSession";
        if (!isUuid(id)) return null;
        const sessionRaw = await one(op, SessionRaw, client.from(OPS_SESSIONS_TABLE).select(SESSION_COLS).eq("id", id).maybeSingle());
        if (!sessionRaw) return null;
        const session = toSession(sessionRaw);
        // Fail closed on every disqualifier: revoked, expired, or an operator
        // that is gone or disabled. Any of these means no usable session.
        if (session.revokedAt !== null) return null;
        if (new Date(session.expiresAt).getTime() <= at.getTime()) return null;
        const operator = await operatorById(op, session.operatorId);
        if (!operator || operator.disabledAt !== null) return null;
        const resolved: ResolvedOpsSession = { session, operator };
        return resolved;
      }),

    revokeSession: (id, at = now()) =>
      run("opsAccounts.revokeSession", async () => {
        const op = "opsAccounts.revokeSession";
        // An unknown or malformed id, or an already-revoked session, is a
        // no-op: the filter matches no row and nothing is written.
        if (!isUuid(id)) return;
        await exec(op, client.from(OPS_SESSIONS_TABLE).update({ revoked_at: at.toISOString() }).eq("id", id).is("revoked_at", null));
      }),

    appendAudit: (entry: OpsAuditEntry) =>
      run("opsAccounts.appendAudit", async () => {
        // Insert only. The append-only trigger (0001's forbid_mutation, 0014)
        // and the withheld update/delete grant both refuse any later change.
        await exec(
          "opsAccounts.appendAudit",
          client.from(OPS_AUDIT_TABLE).insert({
            id: randomUUID(),
            operator_id: entry.operatorId,
            action: entry.action,
            target: entry.target ?? null,
            detail: entry.detail ?? null,
          }),
        );
      }),
  };
}

// ------------------------------------------------------ the ledger reader

/** PostgREST's default `max-rows` on Supabase. The ledger read pages at this size. */
const LEDGER_PAGE = 1000;

const LEDGER_COLS = "action, target, detail, at";

const LedgerRaw = z.object({
  action: z.string(),
  target: z.string().nullable(),
  detail: z.unknown(),
  at: Timestamp,
});

/** A jsonb object is the detail; any other jsonb value (array, scalar, null) reads as no detail. */
function detailOf(value: unknown): LedgerRow["detail"] {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/**
 * The read half of `ops_audit` the console's customer lifecycle needs
 * (`LifecycleLedger` in src/app/_lib/ops/customer-write.ts, ADR-0025, INV-28
 * conditions L4, L5, L6 and L8), over migration 0014's select grant. The app
 * installs it with `installLifecycleLedger(postgresLifecycleLedger())`.
 *
 * `list` returns the rows whose action is one of `actions`, for `target` when
 * given, written at or after `since`, oldest first (then by id, so the paging
 * is stable), every page read: the rate limit and the needs-attention list
 * both miscount on a truncated read. No operator id leaves here; a row is the
 * action, target, detail and time the interface names, nothing more. An empty
 * `actions` list reads nothing and returns []. A malformed argument is
 * `invalid_request` and nothing is read. Read only: ops_audit is append only
 * (0014's grant and trigger), and this factory has no write.
 */
export function postgresLifecycleLedger(options: PostgresOpsAccountsOptions = {}): LifecycleLedger {
  const client = options.client ?? createDbClient(options);
  const { run, rows } = adapterHelpers(options.logger ?? defaultDbLogger);

  return {
    list: ({ actions, target, since }) =>
      run("opsAudit.list", async () => {
        const op = "opsAudit.list";
        if (!Array.isArray(actions) || actions.some((a) => typeof a !== "string" || a.trim() === "")) {
          throw new DbError("invalid_request", op, {}, "actions must be a list of non-blank action labels.");
        }
        if (target !== undefined && (typeof target !== "string" || target.trim() === "")) {
          throw new DbError("invalid_request", op, {}, "target, when given, must be non-blank.");
        }
        if (!(since instanceof Date) || Number.isNaN(since.getTime())) throw new DbError("invalid_request", op, {}, "since is not a valid instant.");
        if (actions.length === 0) return [];
        const wanted = [...new Set(actions)];
        const out: LedgerRow[] = [];
        for (let from = 0; ; from += LEDGER_PAGE) {
          let query = client.from(OPS_AUDIT_TABLE).select(LEDGER_COLS).in("action", wanted).gte("at", since.toISOString());
          if (target !== undefined) query = query.eq("target", target);
          const page = await rows(
            op,
            LedgerRaw,
            query
              .order("at", { ascending: true })
              .order("id", { ascending: true })
              .range(from, from + LEDGER_PAGE - 1),
          );
          for (const raw of page) out.push({ action: raw.action, target: raw.target, detail: detailOf(raw.detail), at: iso(raw.at) });
          if (page.length < LEDGER_PAGE) return out;
        }
      }),
  };
}

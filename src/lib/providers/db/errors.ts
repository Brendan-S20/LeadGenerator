/**
 * The database adapter's one error type. ADR-0005.
 *
 * A `DbError` carries the operation name, a kind, and the Postgres or
 * PostgREST code. It never carries a row value. Suppressed addresses,
 * prospect contact details and interest submissions all travel through this
 * adapter, and PostgREST puts row values in exactly the places an error
 * reporter would copy: `details` ("Failing row contains (...)", "Key
 * (email)=(...) already exists") and sometimes `message` and `hint`. So the
 * mapping below reads the code, the HTTP status and, for a constraint
 * violation, the constraint name (an identifier from our own migrations),
 * and discards every other field of the upstream error. There is no `cause`
 * either, because the cause would be the upstream error object itself.
 */

export type DbErrorKind =
  /** SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY missing or unusable. */
  | "not_configured"
  /** The slug, site or row the operation needs does not exist. */
  | "not_found"
  /** 23505: a unique violation the operation does not treat as idempotent. */
  | "conflict"
  /** 23503, 23514, 23502, 22P02 and kin: the row broke a schema rule. */
  | "constraint"
  /** 42501 or P0001: a revoked privilege or an append-only trigger said no. */
  | "refused"
  /** 401 or 403 from the gateway: the key is wrong, revoked, or not the service role. */
  | "unauthorized"
  /** Any other 4xx: the request itself was malformed. */
  | "invalid_request"
  /** 429 after retries. */
  | "rate_limited"
  /** 5xx after retries. */
  | "upstream"
  /** Our own per-request deadline elapsed. */
  | "timeout"
  /** The request never completed: DNS, TLS, socket. */
  | "transport"
  /** A 2xx whose body does not match the shape we asked for. */
  | "malformed_response";

export interface DbErrorOptions {
  code?: string | null;
  status?: number | null;
  constraint?: string | null;
}

export class DbError extends Error {
  override readonly name = "DbError";
  readonly kind: DbErrorKind;
  /** `tenants.getBySlug`, `suppressions.insert`, and so on. */
  readonly op: string;
  /** The Postgres SQLSTATE or PostgREST `PGRST...` code, when one exists. */
  readonly code: string | null;
  /** The HTTP status, when the request got that far. */
  readonly status: number | null;
  /** A constraint name from our migrations, for constraint and conflict kinds. */
  readonly constraint: string | null;

  constructor(kind: DbErrorKind, op: string, options: DbErrorOptions = {}, detail?: string) {
    const code = options.code ?? null;
    const constraint = options.constraint ?? null;
    const parts = [`db ${op} failed: ${kind}`];
    if (code) parts.push(`(${code})`);
    if (constraint) parts.push(`on ${constraint}`);
    // `detail` is always a fixed string written in this directory, never
    // anything that came back from the database or in from a caller.
    super(detail ? `${parts.join(" ")}. ${detail}` : parts.join(" "));
    this.kind = kind;
    this.op = op;
    this.code = code;
    this.status = options.status ?? null;
    this.constraint = constraint;
  }
}

export function isDbError(value: unknown): value is DbError {
  return value instanceof DbError;
}

/**
 * The database answered, and refused the values themselves: SQLSTATE class 22
 * (data) or 23 (integrity), or PostgREST could not read the body they made
 * (PGRST102, a surrogate without its pair), so the same write fails the same
 * way again. A unique conflict is a race, not a refusal, and everything else (an outage, a
 * timeout, a permission) may pass later.
 */
export function isValueRefusal(value: unknown): value is DbError {
  return isDbError(value) && value.code !== null && /^(2[23]|PGRST102$)/.test(value.code) && value.code !== "23505";
}

/**
 * The names the fetch wrapper in `client.ts` gives the errors it throws.
 * postgrest-js catches a thrown fetch error and reports it as
 * `{ message: "<name>: <message>", code: "" }`, so the name is the only
 * channel that survives the trip, and it is how `fromPostgrest` tells a
 * timeout from a dead socket.
 */
export const FETCH_TIMEOUT_NAME = "NorthlightDbTimeout";
export const FETCH_TRANSPORT_NAME = "NorthlightDbTransport";

/** The shape of a supabase-js / postgrest-js error, read field by field. */
export interface UpstreamError {
  readonly code?: unknown;
  readonly message?: unknown;
}

const CONSTRAINT_KINDS = new Set(["23503", "23514", "23502", "22P02", "22001", "22003", "22007", "22008", "23P01"]);
const REFUSED_KINDS = new Set(["42501", "P0001"]);

/**
 * Maps an upstream error to a `DbError`. Reads `code` and the HTTP status;
 * reads `message` only to extract a fetch-wrapper name or a constraint
 * identifier, both matched against fixed patterns so no free text escapes.
 */
export function fromPostgrest(op: string, error: UpstreamError, status: number | null): DbError {
  const code = typeof error.code === "string" && /^[A-Z0-9]{5}$|^PGRST\d{3}$/.test(error.code) ? error.code : null;
  const message = typeof error.message === "string" ? error.message : "";
  const httpStatus = typeof status === "number" && status > 0 ? status : null;

  if (message.startsWith(`${FETCH_TIMEOUT_NAME}:`)) return new DbError("timeout", op);
  if (message.startsWith(`${FETCH_TRANSPORT_NAME}:`)) return new DbError("transport", op);
  // postgrest-js reports a caller-side abort as status 0 with no code.
  if (httpStatus === null && code === null) return new DbError("transport", op);

  const constraintMatch = /constraint "([a-z0-9_]{1,63})"/.exec(message);
  const constraint = constraintMatch?.[1] ?? null;
  const options = { code, status: httpStatus, constraint };

  if (code === "23505") return new DbError("conflict", op, options);
  if (code !== null && CONSTRAINT_KINDS.has(code)) return new DbError("constraint", op, options);
  // A trigger's raise text can quote a row id, so no constraint for P0001.
  if (code !== null && REFUSED_KINDS.has(code)) return new DbError("refused", op, { code, status: httpStatus });
  if (httpStatus === 401 || httpStatus === 403) return new DbError("unauthorized", op, { code, status: httpStatus });
  if (httpStatus === 429) return new DbError("rate_limited", op, { code, status: httpStatus });
  if (httpStatus !== null && httpStatus >= 500) return new DbError("upstream", op, { code, status: httpStatus });
  return new DbError("invalid_request", op, { code, status: httpStatus });
}

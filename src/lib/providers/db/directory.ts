import { DbError } from "./errors";
import { isValidInstant } from "./rules";

/**
 * Issue #125, ADR-0048: the owner's opt-in to the pro directory. The table
 * name, the field lengths and the trade shape are kept in step with
 * 0048_directory_listings.sql (directory-migration.test.ts).
 *
 * The directory store is its own interface, not a member of `Db`: `types.ts`
 * is held by open drafts, so wiring it onto `Db` waits for them. The
 * application builds it through `src/app/_lib/directory/wiring.ts`.
 */

export const DIRECTORY_LISTINGS_TABLE = "directory_listings";

export const DIRECTORY_STATEMENT_MAX = 600;
export const DIRECTORY_ACTOR_MAX = 128;
/** The same shape 0048's CHECK holds. */
export const DIRECTORY_TRADE_SHAPE = /^[a-z][a-z_]{1,39}$/;
/** Opted-in rows the directory reads per request. A bound, not a page size. */
export const DIRECTORY_READ_MAX = 2000;

/** One `directory_listings` row, keyed by the tenant's slug. */
export interface DirectoryListingRow {
  readonly slug: string;
  readonly trade: string;
  readonly statement: string;
  readonly optedInBy: string;
  readonly optedInAt: string;
  readonly withdrawnAt: string | null;
  readonly publishedAt: string | null;
}

/** The confirmed facts a profile may show (business_facts), and nothing else. */
export interface DirectoryFacts {
  readonly displayName: string;
  readonly phone: string | null;
  readonly city: string | null;
  readonly region: string | null;
  readonly postalCode: string | null;
  readonly serviceArea: readonly string[];
  readonly hours: Readonly<Record<string, string>> | null;
  readonly services: readonly { readonly name: string; readonly description?: string }[];
  readonly licenses: readonly { readonly kind: string; readonly number?: string }[];
  readonly yearFounded: number | null;
}

/** An opted-in, not withdrawn row with the reads a profile needs. Not yet a listing: `isPublicTenant` decides that. */
export interface DirectoryCandidate {
  readonly listing: DirectoryListingRow;
  readonly vertical: string | null;
  readonly customDomain: string | null;
  /**
   * `subscriptions.state`, or null with no subscription row. The directory
   * lists only `active` (issue #125): 0035 keeps a past_due site serving, so
   * `isPublicTenant` alone would list it. The listing row is never touched by
   * a billing change, so a plan that returns to active is listed again with
   * no new opt-in.
   */
  readonly subscriptionState: string | null;
  /** Null when the tenant has no confirmed facts yet: such a tenant is never listed. */
  readonly facts: DirectoryFacts | null;
}

export interface DirectoryOptInInput {
  readonly trade: string;
  readonly statement: string;
  readonly by: string;
  readonly at: Date;
  /** Whether the site was public at opt-in; sets published_at the first time. */
  readonly publicNow: boolean;
}

export interface DirectoryWithdrawInput {
  readonly at: Date;
}

export interface DirectoryStore {
  /** The tenant's row, opted in or withdrawn, or null when it never opted in. */
  listingFor(slug: string): Promise<DirectoryListingRow | null>;
  /** Opts in, or opts in again after a withdrawal, or changes the trade while opted in. */
  optIn(slug: string, input: DirectoryOptInInput): Promise<DirectoryListingRow>;
  /** Withdraws. A row already withdrawn, or no row, is `not_found`. */
  withdraw(slug: string, input: DirectoryWithdrawInput): Promise<DirectoryListingRow>;
  /** Every opted-in, not withdrawn row, with its facts, at most `DIRECTORY_READ_MAX`. */
  candidates(): Promise<DirectoryCandidate[]>;
  /** One tenant's candidate by slug, or null when not opted in or withdrawn. */
  candidate(slug: string): Promise<DirectoryCandidate | null>;
}

function oneLine(op: string, value: unknown, field: string, max: number): string {
  if (typeof value !== "string") throw new DbError("invalid_request", op, {}, `${field} must be text.`);
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > max || /[\0\r\n]/.test(trimmed)) {
    throw new DbError("invalid_request", op, {}, `${field} is outside its allowed length.`);
  }
  return trimmed;
}

export function validOptIn(op: string, input: DirectoryOptInInput): DirectoryOptInInput {
  if (typeof input.trade !== "string" || !DIRECTORY_TRADE_SHAPE.test(input.trade)) {
    throw new DbError("invalid_request", op, {}, "trade is not a trade id.");
  }
  if (typeof input.statement !== "string" || input.statement.trim().length < 1 || input.statement.trim().length > DIRECTORY_STATEMENT_MAX) {
    throw new DbError("invalid_request", op, {}, "statement is outside its allowed length.");
  }
  if (!(input.at instanceof Date) || !isValidInstant(input.at)) throw new DbError("invalid_request", op, {}, "at must be a valid instant.");
  return {
    trade: input.trade,
    statement: input.statement.trim(),
    by: oneLine(op, input.by, "by", DIRECTORY_ACTOR_MAX),
    at: input.at,
    publicNow: input.publicNow === true,
  };
}

export function validWithdraw(op: string, input: DirectoryWithdrawInput): DirectoryWithdrawInput {
  if (!(input.at instanceof Date) || !isValidInstant(input.at)) throw new DbError("invalid_request", op, {}, "at must be a valid instant.");
  return { at: input.at };
}

/**
 * The next row for an opt-in, from the current one, holding 0048's guard in
 * code too: a re-opt-in is a new agreement dated after the withdrawal, and
 * while opted in only the trade changes.
 */
export function nextOptIn(op: string, slug: string, current: DirectoryListingRow | null, input: DirectoryOptInInput): DirectoryListingRow {
  const at = input.at.toISOString();
  const published = current?.publishedAt ?? (input.publicNow ? at : null);
  if (current === null) {
    return { slug, trade: input.trade, statement: input.statement, optedInBy: input.by, optedInAt: at, withdrawnAt: null, publishedAt: published };
  }
  if (current.withdrawnAt !== null) {
    if (input.at.getTime() <= new Date(current.withdrawnAt).getTime()) {
      throw new DbError("conflict", op, {}, "Opting in again needs a time after the withdrawal.");
    }
    return { slug, trade: input.trade, statement: input.statement, optedInBy: input.by, optedInAt: at, withdrawnAt: null, publishedAt: published };
  }
  return { ...current, trade: input.trade, publishedAt: published };
}

/**
 * An in-memory store for tests and for files mode, where no tenant is ever
 * public (`resolvePublishedTenant` answers null outside postgres), so nothing
 * it holds is ever listed.
 */
export function memoryDirectory(
  seed: { facts?: Record<string, DirectoryFacts>; vertical?: Record<string, string | null>; subscription?: Record<string, string | null> } = {},
): DirectoryStore & {
  readonly rows: Map<string, DirectoryListingRow>;
  /** Tests move a tenant's plan state here, the way the billing webhook moves `subscriptions.state`. */
  readonly subscription: Record<string, string | null>;
} {
  const rows = new Map<string, DirectoryListingRow>();
  const facts = seed.facts ?? {};
  const vertical = seed.vertical ?? {};
  const subscription: Record<string, string | null> = { ...(seed.subscription ?? {}) };
  const toCandidate = (row: DirectoryListingRow): DirectoryCandidate => ({
    listing: row,
    vertical: vertical[row.slug] ?? null,
    customDomain: null,
    subscriptionState: subscription[row.slug] ?? null,
    facts: facts[row.slug] ?? null,
  });
  return {
    rows,
    subscription,
    async listingFor(slug) {
      return rows.get(slug) ?? null;
    },
    async optIn(slug, raw) {
      const input = validOptIn("directory.optIn", raw);
      const next = nextOptIn("directory.optIn", slug, rows.get(slug) ?? null, input);
      rows.set(slug, next);
      return next;
    },
    async withdraw(slug, raw) {
      const input = validWithdraw("directory.withdraw", raw);
      const current = rows.get(slug);
      if (!current || current.withdrawnAt !== null) throw new DbError("not_found", "directory.withdraw", {}, "No opted-in listing for that slug.");
      const at = input.at.getTime() < new Date(current.optedInAt).getTime() ? current.optedInAt : input.at.toISOString();
      const next = { ...current, withdrawnAt: at };
      rows.set(slug, next);
      return next;
    },
    async candidates() {
      return [...rows.values()].filter((r) => r.withdrawnAt === null).slice(0, DIRECTORY_READ_MAX).map(toCandidate);
    },
    async candidate(slug) {
      const row = rows.get(slug);
      return row && row.withdrawnAt === null ? toCandidate(row) : null;
    },
  };
}

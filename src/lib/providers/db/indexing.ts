import { DbError } from "./errors";
import { isValidInstant } from "./rules";

/**
 * Issue #41: Brendan's per-site index approval (ADR-0055). The shapes the
 * files store and the postgres adapter share. The table name, the action
 * list, the reason pattern and the lengths are kept in step with
 * supabase/migrations/0057_site_indexing.sql (indexing-migration.test.ts),
 * so the files store refuses what the database refuses.
 *
 * `Db` (types.ts) does not grow a member for this: the postgres adapter is
 * reached through `pgHelpersOf` (postgres.ts) from the app store, so the
 * interface file stays as the open PRs left it.
 */

export const INDEX_APPROVAL_EVENTS_TABLE = "index_approval_events";

export type IndexApprovalAction = "approve" | "revoke";
export const INDEX_APPROVAL_ACTIONS: readonly IndexApprovalAction[] = ["approve", "revoke"];

export const INDEX_ACTOR_MAX = 128;
export const INDEX_PATHS_MAX = 50;
const REASON = /^[a-z][a-z_]{0,39}$/;

/** `tenants.index_approved_at` and `index_approved_by`: both set, or both null. */
export interface IndexApprovalState {
  readonly approvedAt: string | null;
  readonly approvedBy: string | null;
}

export const NOT_APPROVED: IndexApprovalState = Object.freeze({ approvedAt: null, approvedBy: null });

export interface IndexApprovalEventInput {
  readonly action: IndexApprovalAction;
  readonly actor: string;
  /** The page paths the approval covers. Empty on a revoke. */
  readonly paths: readonly string[];
  /** Why, on a revoke: `operator`, `takedown_request`, `operator_hold`, `owner_takedown_request`. Null on an approve. */
  readonly reason: string | null;
  readonly at: Date;
}

export interface IndexApprovalEventRow {
  readonly slug: string;
  readonly action: IndexApprovalAction;
  readonly actor: string;
  readonly paths: readonly string[];
  readonly reason: string | null;
  readonly at: string;
}

export interface IndexingTable {
  /** The approval columns, `NOT_APPROVED` for a slug with no row. */
  state(slug: string): Promise<IndexApprovalState>;
  /** Sets both columns and writes one `approve` row. */
  approve(slug: string, event: Omit<IndexApprovalEventInput, "action" | "reason">): Promise<void>;
  /** Clears both columns and writes one `revoke` row. */
  revoke(slug: string, event: Omit<IndexApprovalEventInput, "action" | "paths">): Promise<void>;
  /** Every approve and revoke for the slug, oldest first. */
  events(slug: string): Promise<IndexApprovalEventRow[]>;
}

function refuse(op: string, detail: string): never {
  throw new DbError("invalid_request", op, {}, detail);
}

export function validIndexEvent(op: string, input: IndexApprovalEventInput): IndexApprovalEventInput {
  if (!INDEX_APPROVAL_ACTIONS.includes(input.action)) refuse(op, "action is not approve or revoke.");
  const actor = typeof input.actor === "string" ? input.actor.trim() : "";
  if (actor.length < 1 || actor.length > INDEX_ACTOR_MAX) refuse(op, "actor is blank or too long.");
  if (!Array.isArray(input.paths) || input.paths.length > INDEX_PATHS_MAX) refuse(op, `paths must hold at most ${INDEX_PATHS_MAX} entries.`);
  if (!input.paths.every((p) => typeof p === "string" && p.startsWith("/") && !/[\0\r\n]/.test(p))) refuse(op, "every path must be root-relative.");
  if (input.reason !== null && (typeof input.reason !== "string" || !REASON.test(input.reason))) refuse(op, "reason is not a code.");
  if (!(input.at instanceof Date) || !isValidInstant(input.at)) refuse(op, "at must be a valid instant.");
  return { action: input.action, actor, paths: [...input.paths], reason: input.reason, at: input.at };
}

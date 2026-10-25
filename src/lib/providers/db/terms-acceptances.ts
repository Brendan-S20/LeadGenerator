import { DbError } from "./errors";
import type { TermsAcceptanceInput } from "./types";

/**
 * 0036's table and the checks both adapters run before a write, so the fake
 * refuses what the database refuses (issue #55).
 * `terms-acceptance-migration.test.ts` reads the migration against these.
 */

export const TERMS_ACCEPTANCES_TABLE = "terms_acceptances";
/** 0036's `session_id` CHECK: a Stripe or fake checkout session id. */
export const TERMS_SESSION_ID_PATTERN = /^cs_[A-Za-z0-9_]{1,200}$/;
/** 0036's `terms_version` CHECK: the Terms page's effective date. */
export const TERMS_VERSION_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function refuse(op: string, detail: string): never {
  throw new DbError("invalid_request", op, {}, detail);
}

export function validAcceptance(op: string, input: TermsAcceptanceInput): TermsAcceptanceInput {
  if (!TERMS_SESSION_ID_PATTERN.test(input.sessionId)) refuse(op, "session id is not a checkout session id.");
  if (input.termsOfService !== "accepted") refuse(op, "only an accepted Terms box is recorded.");
  if (!TERMS_VERSION_PATTERN.test(input.termsVersion)) refuse(op, "terms version is not a YYYY-MM-DD date.");
  if (Number.isNaN(input.acceptedAt.getTime())) refuse(op, "acceptedAt is not a time.");
  if (typeof input.live !== "boolean") refuse(op, "live is not a boolean.");
  return input;
}

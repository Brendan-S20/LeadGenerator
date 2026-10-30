import { DbError } from "./errors";
import { isValidInstant } from "./rules";
import type { ReviewCustomerInput, ReviewSendOutcome, ReviewSendStep } from "./types";

/**
 * Issue #65: the owner's past customers for review request emails. The table
 * name, the field lengths, the sources, the outcomes, the reminder gap and the
 * cap are kept in step with 0042_review_request_customers.sql
 * (review-customers-migration.test.ts).
 */

export const REVIEW_CUSTOMERS_TABLE = "review_request_customers";

export const REVIEW_CUSTOMER_NAME_MAX = 80;
export const REVIEW_CUSTOMER_EMAIL_MIN = 6;
export const REVIEW_CUSTOMER_EMAIL_MAX = 254;
export const REVIEW_STATEMENT_MAX = 600;
export const REVIEW_ACTOR_MAX = 128;
/** Customers per tenant. */
export const REVIEW_CUSTOMERS_MAX = 500;
/** The reminder goes no sooner than this after the request. */
export const REVIEW_REMINDER_AFTER_DAYS = 7;

/** How a customer was added: typed one at a time, or a row of an uploaded CSV. */
export const REVIEW_CUSTOMER_SOURCES = ["owner_single", "owner_csv"] as const;
export const REVIEW_SEND_OUTCOMES = ["sent", "suppressed", "failed"] as const;
export const REVIEW_SEND_STEPS = ["request", "reminder"] as const;

const DAY_MS = 24 * 60 * 60 * 1000;
export const REVIEW_REMINDER_AFTER_MS = REVIEW_REMINDER_AFTER_DAYS * DAY_MS;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** The same shape 0042's CHECK holds: no space, one @, a dot after it. */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isReviewCustomerId(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

export function isReviewSendStep(value: unknown): value is ReviewSendStep {
  return typeof value === "string" && (REVIEW_SEND_STEPS as readonly string[]).includes(value);
}

export function isReviewSendOutcome(value: unknown): value is ReviewSendOutcome {
  return typeof value === "string" && (REVIEW_SEND_OUTCOMES as readonly string[]).includes(value);
}

/** Trim and lowercase, the one normalization the suppression list uses too. */
export function normalizeReviewEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/** True when the normalized address fits 0042's CHECK. */
export function reviewEmailOk(normalized: string): boolean {
  return normalized.length >= REVIEW_CUSTOMER_EMAIL_MIN && normalized.length <= REVIEW_CUSTOMER_EMAIL_MAX && EMAIL_SHAPE.test(normalized);
}

function oneLine(op: string, value: unknown, field: string, max: number): string {
  if (typeof value !== "string") throw new DbError("invalid_request", op, {}, `${field} must be text.`);
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > max || /[\0\r\n]/.test(trimmed)) {
    throw new DbError("invalid_request", op, {}, `${field} is outside its allowed length.`);
  }
  return trimmed;
}

export function validInstant(op: string, at: unknown): Date {
  if (!(at instanceof Date) || !isValidInstant(at)) throw new DbError("invalid_request", op, {}, "at must be a valid instant.");
  return at;
}

export function validReviewCustomer(op: string, input: ReviewCustomerInput): ReviewCustomerInput {
  const email = normalizeReviewEmail(typeof input.email === "string" ? input.email : "");
  if (!reviewEmailOk(email)) throw new DbError("invalid_request", op, {}, "email is not an address.");
  if (!(REVIEW_CUSTOMER_SOURCES as readonly string[]).includes(input.source)) {
    throw new DbError("invalid_request", op, {}, "source is not a known source.");
  }
  if (typeof input.statement !== "string" || input.statement.trim().length < 1 || input.statement.trim().length > REVIEW_STATEMENT_MAX) {
    throw new DbError("invalid_request", op, {}, "statement is outside its allowed length.");
  }
  return {
    name: oneLine(op, input.name, "name", REVIEW_CUSTOMER_NAME_MAX),
    email,
    source: input.source,
    statement: input.statement.trim(),
    statedBy: oneLine(op, input.statedBy, "statedBy", REVIEW_ACTOR_MAX),
    at: validInstant(op, input.at),
  };
}

import { DbError } from "./errors";
import { isValidInstant } from "./rules";
import type { ChangeRequestInsert, ChangeRequestStatus } from "./types";

export const CHANGE_REQUESTS_TABLE = "change_requests";

export const CHANGE_REQUEST_STATUSES = ["received", "in_progress", "done"] as const;

export const CHANGE_REQUEST_SUMMARY_MAX = 200;
export const CHANGE_REQUEST_PAGE_MAX = 120;
export const CHANGE_REQUEST_DETAIL_MAX = 1000;
export const CHANGE_REQUEST_ACTOR_MAX = 128;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const STATUS_SET: ReadonlySet<string> = new Set(CHANGE_REQUEST_STATUSES);

export function isChangeRequestStatus(value: string): value is ChangeRequestStatus {
  return STATUS_SET.has(value);
}

function noNul(value: string): boolean {
  return !value.includes("\0");
}

function cleanText(op: string, value: unknown, field: string, max: number): string {
  if (typeof value !== "string") throw new DbError("invalid_request", op, {}, `${field} must be text.`);
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > max || !noNul(trimmed)) {
    throw new DbError("invalid_request", op, {}, `${field} is outside its allowed length.`);
  }
  return trimmed;
}

export function validChangeRequestInsert(op: string, input: ChangeRequestInsert): ChangeRequestInsert {
  const requestedAt = input.requestedAt instanceof Date ? input.requestedAt : null;
  if (!requestedAt || !isValidInstant(requestedAt)) {
    throw new DbError("invalid_request", op, {}, "requestedAt must be a valid instant.");
  }
  const detail = input.detail === null ? null : cleanOptionalText(op, input.detail, "detail", CHANGE_REQUEST_DETAIL_MAX);
  return {
    requestedBy: cleanText(op, input.requestedBy, "requestedBy", CHANGE_REQUEST_ACTOR_MAX),
    summary: cleanText(op, input.summary, "summary", CHANGE_REQUEST_SUMMARY_MAX),
    pagePath: cleanText(op, input.pagePath, "pagePath", CHANGE_REQUEST_PAGE_MAX),
    detail,
    requestedAt,
  };
}

function cleanOptionalText(op: string, value: unknown, field: string, max: number): string | null {
  if (typeof value !== "string") throw new DbError("invalid_request", op, {}, `${field} must be text.`);
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > max || !noNul(trimmed)) throw new DbError("invalid_request", op, {}, `${field} is outside its allowed length.`);
  return trimmed;
}

export function validChangeRequestStatus(op: string, value: unknown): ChangeRequestStatus {
  if (typeof value !== "string" || !isChangeRequestStatus(value)) throw new DbError("invalid_request", op, {}, "status is not allowed.");
  return value;
}

export function validChangeRequestId(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

/** 0040's ops view of done requests: a whole number from 1 to this. */
export const CHANGE_REQUEST_RECENT_DONE_MAX = 100;

export function validRecentLimit(op: string, value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > CHANGE_REQUEST_RECENT_DONE_MAX) {
    throw new DbError("invalid_request", op, {}, "limit is outside its allowed range.");
  }
  return value;
}

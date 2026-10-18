import { DbError } from "./errors";
import type { PublishEventAction, PublishEventInput, PublishReviewInput } from "./types";

/**
 * 0032's tables and the checks both adapters run before a write, so the fake
 * refuses what the database refuses (ADR-0034). `publish-migration.test.ts`
 * reads the migration against these.
 */

export const PUBLISH_REVIEWS_TABLE = "publish_reviews";
export const PUBLISH_EVENTS_TABLE = "publish_events";
export const RESOLVE_PUBLISHED_FUNCTION = "resolve_published_tenant";

export const PUBLISH_EVENT_ACTIONS: readonly PublishEventAction[] = ["publish", "refused", "unpublish"];
/** 0032's `result` CHECK. */
export const PUBLISH_RESULT_PATTERN = /^[a-z][a-z_]{0,39}$/;
/** 0032's `pages_sha256` CHECK. */
export const PAGES_SHA256_PATTERN = /^[0-9a-f]{64}$/;
export const PUBLISH_MAX_PATHS = 50;
export const PUBLISH_MAX_RULES = 50;

const between = (value: string, low: number, high: number): boolean => value.trim().length >= low && value.trim().length <= high;

function refuse(op: string, detail: string): never {
  throw new DbError("invalid_request", op, {}, detail);
}

export function validReview(op: string, input: PublishReviewInput): PublishReviewInput {
  if (!between(input.accountId, 1, 200)) refuse(op, "account id is blank.");
  if (!between(input.ownerEmail, 3, 320) || input.ownerEmail.indexOf("@") < 1) refuse(op, "owner email is not an address.");
  if (!between(input.siteRef, 1, 128)) refuse(op, "site ref is blank or too long.");
  if (!PAGES_SHA256_PATTERN.test(input.pagesSha256)) refuse(op, "pages digest is not sha256 hex.");
  if (input.paths.length < 1 || input.paths.length > PUBLISH_MAX_PATHS || input.paths.some((p) => !p.startsWith("/"))) {
    refuse(op, "paths must be 1 to 50 page paths.");
  }
  if (Number.isNaN(input.confirmedAt.getTime())) refuse(op, "confirmedAt is not a time.");
  return input;
}

export function validEvent(op: string, event: PublishEventInput): PublishEventInput {
  if (!PUBLISH_EVENT_ACTIONS.includes(event.action)) refuse(op, "unknown publish action.");
  if (!PUBLISH_RESULT_PATTERN.test(event.result)) refuse(op, "result is not a code.");
  if (!between(event.actor, 1, 128)) refuse(op, "actor is blank or too long.");
  if (event.siteRef !== null && !between(event.siteRef, 1, 128)) refuse(op, "site ref is blank or too long.");
  if (event.action === "publish" && event.siteRef === null) refuse(op, "a publish names the version it put live.");
  if (event.rules.length > PUBLISH_MAX_RULES || event.rules.some((r) => !between(r, 1, 200))) refuse(op, "rules must be up to 50 rule ids.");
  if (Number.isNaN(event.at.getTime())) refuse(op, "at is not a time.");
  return event;
}

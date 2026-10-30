import { DbError } from "./errors";
import { isValidInstant } from "./rules";
import type { CallActor, CallSlotInput, LandingPageInput } from "./types";

/**
 * Issue #70: the Command plan's service lines. The table names, the field
 * lengths, the call length range and the landing page cap are kept in step
 * with 0043_command_service.sql (command-service-migration.test.ts).
 */

export const COMMAND_CONTACTS_TABLE = "command_contacts";
export const CALL_SLOTS_TABLE = "call_slots";
export const CALL_BOOKINGS_TABLE = "call_bookings";
export const QUARTERLY_REFRESHES_TABLE = "quarterly_refreshes";
export const LANDING_PAGES_TABLE = "landing_pages";
export const RESCHEDULE_CALL_RPC = "reschedule_call_booking";

export const CALL_MINUTES_MIN = 15;
export const CALL_MINUTES_MAX = 90;
export const CALL_ACTORS = ["owner", "ops"] as const;
export const ACTOR_MAX = 128;
export const CONTACT_EMAIL_MAX = 254;
export const SEASON_NOTE_MAX = 600;
export const REFRESH_CHANGES_MAX = 2000;
export const LANDING_NAME_MAX = 80;
export const LANDING_NOTE_MAX = 300;
/** Landing pages per tenant. Command's service page cap; the page cap check in the app is the tighter rule. */
export const LANDING_PAGES_MAX = 15;
/** `/go/` and a lowercase slug, as 0043's CHECK holds. */
export const LANDING_PATH = /^\/go\/[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const LANDING_PATH_MAX = 84;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isCommandRowId(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

export function isCallActor(value: unknown): value is CallActor {
  return typeof value === "string" && (CALL_ACTORS as readonly string[]).includes(value);
}

export function normalizeContactEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/**
 * A named contact is one of our own addresses: the booking email copies the
 * owner's address and the call to it (compliance ruling on #70, item 4).
 * 0043 holds the same domain in its CHECK.
 */
export const CONTACT_DOMAIN = "@customerready.app";

export function contactEmailOk(normalized: string): boolean {
  return normalized.length >= 6 && normalized.length <= CONTACT_EMAIL_MAX && EMAIL_SHAPE.test(normalized) && normalized.endsWith(CONTACT_DOMAIN);
}

export function validAt(op: string, at: unknown): Date {
  if (!(at instanceof Date) || !isValidInstant(at)) throw new DbError("invalid_request", op, {}, "at must be a valid instant.");
  return at;
}

export function oneLine(op: string, value: unknown, field: string, max: number): string {
  if (typeof value !== "string") throw new DbError("invalid_request", op, {}, `${field} must be text.`);
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > max || /[\0\r\n]/.test(trimmed)) {
    throw new DbError("invalid_request", op, {}, `${field} is outside its allowed length.`);
  }
  return trimmed;
}

/** Text that may run to several lines (a season note, a change list). */
export function block(op: string, value: unknown, field: string, max: number): string {
  if (typeof value !== "string") throw new DbError("invalid_request", op, {}, `${field} must be text.`);
  const trimmed = value.replace(/\r\n/g, "\n").trim();
  if (trimmed.length < 1 || trimmed.length > max || trimmed.includes("\0")) {
    throw new DbError("invalid_request", op, {}, `${field} is outside its allowed length.`);
  }
  return trimmed;
}

export function validSlot(op: string, input: CallSlotInput): CallSlotInput {
  if (!Number.isInteger(input.minutes) || input.minutes < CALL_MINUTES_MIN || input.minutes > CALL_MINUTES_MAX) {
    throw new DbError("invalid_request", op, {}, "minutes is outside its allowed range.");
  }
  return { startsAt: validAt(op, input.startsAt), minutes: input.minutes, by: oneLine(op, input.by, "by", ACTOR_MAX), at: validAt(op, input.at) };
}

export function validLanding(op: string, input: LandingPageInput): LandingPageInput {
  if (typeof input.path !== "string" || input.path.length > LANDING_PATH_MAX || !LANDING_PATH.test(input.path)) {
    throw new DbError("invalid_request", op, {}, "path is not a landing page path.");
  }
  return {
    path: input.path,
    serviceName: oneLine(op, input.serviceName, "serviceName", LANDING_NAME_MAX),
    areaName: oneLine(op, input.areaName, "areaName", LANDING_NAME_MAX),
    requestNote: oneLine(op, input.requestNote, "requestNote", LANDING_NOTE_MAX),
    by: oneLine(op, input.by, "by", ACTOR_MAX),
    at: validAt(op, input.at),
  };
}

/**
 * The input rules both implementations of `factAttestations` and
 * `factCorrections` apply before anything is written (migration 0021,
 * L10-kk2). One set of zod schemas, so the fake and the postgres adapter
 * refuse exactly the same inputs, and the postgres adapter refuses them
 * before a request leaves the process. 0021's CHECKs stay the backstop.
 *
 * Every refusal is `invalid_request` with a fixed message that names at most
 * a property path, never a value: a correction note is an owner's own words.
 */

import { z } from "zod";
import { DbError } from "./errors";
import { isInstantString, nonBlank, SHA256_HEX } from "./rules";
import {
  FACT_CONFIRM_FIELDS,
  FACT_CORRECTION_NOTE_MAX,
  FACT_CORRECTION_RESOLUTIONS,
  FACT_CORRECTION_VERIFIED_SOURCES,
  OWNER_ENTERED_FACT_FIELDS,
  type FactAttestationInsert,
  type FactAttestationRow,
  type FactCorrectionInsert,
  type FactCorrectionResolveAct,
  type FactCorrectionRow,
  type OwnerEnteredFactInsert,
  type OwnerEnteredFactRow,
} from "./types";

export const FACT_ATTESTATIONS_TABLE = "fact_attestations";
export const FACT_CORRECTIONS_TABLE = "fact_corrections";

/** Lowercase only: Postgres answers a uuid in lowercase, and a row must read back equal to what was written. */
export const LOWER_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Postgres text cannot hold NUL; refuse it here rather than as a 400 from PostgREST. */
const Text = z.string().refine((s) => !s.includes("\u0000"), "nul");
const NonBlank = Text.refine((s) => nonBlank(s), "blank");
const Instant = z.string().refine((s) => isInstantString(s), "instant");
const Sha256 = z.string().regex(SHA256_HEX);
const Field = z.enum(FACT_CONFIRM_FIELDS);
/** Characters as Postgres's `length(text)` counts them: code points, not UTF-16 units. */
const codePoints = (s: string) => [...s].length;

const AttestationInsert = z
  .object({
    confirmationId: z.string().regex(LOWER_UUID),
    factsVersion: Sha256,
    field: Field,
    provenance: z.literal("operator"),
    suggestionShown: z.literal(false),
    suggestionMatch: z.literal("no_suggestion_shown"),
    confirmedValueSha256: Sha256,
    attestationWording: NonBlank,
    actor: NonBlank,
    createdAt: Instant,
  })
  .strict();

const Confirmation = z
  .array(AttestationInsert)
  .min(1)
  .max(FACT_CONFIRM_FIELDS.length)
  .superRefine((rows, ctx) => {
    const first = rows[0];
    if (!first) return;
    const fields = new Set<string>();
    rows.forEach((row, i) => {
      if (
        row.confirmationId !== first.confirmationId ||
        row.factsVersion !== first.factsVersion ||
        row.actor !== first.actor ||
        row.attestationWording !== first.attestationWording ||
        new Date(row.createdAt).getTime() !== new Date(first.createdAt).getTime()
      ) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [i], message: "one confirmation is one act" });
      }
      if (fields.has(row.field)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [i, "field"], message: "repeated" });
      fields.add(row.field);
    });
  });

/** Issue #227: one owner-typed row. 0001's shape, with no version and no confirmation id. */
const OwnerEnteredInsert = z
  .object({
    field: z.enum(OWNER_ENTERED_FACT_FIELDS),
    provenance: z.literal("typed"),
    suggestionShown: z.literal(false),
    suggestionMatch: z.literal("no_suggestion_shown"),
    confirmedValueSha256: Sha256,
    attestationWording: NonBlank,
    actor: NonBlank,
    createdAt: Instant,
  })
  .strict();

const OwnerEntered = z
  .array(OwnerEnteredInsert)
  .min(1)
  .max(OWNER_ENTERED_FACT_FIELDS.length)
  .superRefine((rows, ctx) => {
    const first = rows[0];
    if (!first) return;
    const fields = new Set<string>();
    rows.forEach((row, i) => {
      if (
        row.actor !== first.actor ||
        row.attestationWording !== first.attestationWording ||
        new Date(row.createdAt).getTime() !== new Date(first.createdAt).getTime()
      ) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [i], message: "one save is one act" });
      }
      if (fields.has(row.field)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [i, "field"], message: "repeated" });
      fields.add(row.field);
    });
  });

const CorrectionInsert = z
  .object({
    factsVersion: Sha256,
    fields: z
      .array(Field)
      .max(FACT_CONFIRM_FIELDS.length)
      .refine((fields) => new Set(fields).size === fields.length, "repeated"),
    note: Text.refine((s) => codePoints(s) <= FACT_CORRECTION_NOTE_MAX, "cap"),
    reportedBy: NonBlank,
    reportedAt: Instant,
  })
  .strict()
  .refine((input) => input.fields.length > 0 || nonBlank(input.note), { message: "says nothing", path: ["note"] });

const ResolveAct = z
  .object({
    resolvedBy: NonBlank,
    resolvedAt: Instant,
    resolution: z.enum(FACT_CORRECTION_RESOLUTIONS),
    verifiedSource: z.enum(FACT_CORRECTION_VERIFIED_SOURCES).optional(),
  })
  .strict();

function refuse(op: string, what: string, error: z.ZodError): never {
  const path = error.issues[0]?.path.join(".") || "(root)";
  throw new DbError("invalid_request", op, {}, `Not a valid ${what} at ${path}.`);
}

/** The rows of one confirmation, validated, with `createdAt` normalized; throws `invalid_request`. */
export function validConfirmation(op: string, rows: readonly FactAttestationInsert[]): FactAttestationInsert[] {
  const parsed = Confirmation.safeParse(rows);
  if (!parsed.success) refuse(op, "confirmation", parsed.error);
  return parsed.data.map((row) => ({ ...row, createdAt: new Date(row.createdAt).toISOString() }));
}

/** Issue #227: the rows of one owner save, validated, with `createdAt` normalized; throws `invalid_request`. */
export function validOwnerEntered(op: string, rows: readonly OwnerEnteredFactInsert[]): OwnerEnteredFactInsert[] {
  const parsed = OwnerEntered.safeParse(rows);
  if (!parsed.success) refuse(op, "owner entry", parsed.error);
  return parsed.data.map((row) => ({ ...row, createdAt: new Date(row.createdAt).toISOString() }));
}

const OWNER_FIELD_INDEX = new Map<string, number>(OWNER_ENTERED_FACT_FIELDS.map((key, i) => [key, i]));

/** `ownerEnteredFacts.listBySlug`'s order, shared so both implementations agree. */
export function byOwnerEnteredOrder(a: OwnerEnteredFactRow, b: OwnerEnteredFactRow): number {
  const t = a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0;
  return t || (OWNER_FIELD_INDEX.get(a.field) ?? 0) - (OWNER_FIELD_INDEX.get(b.field) ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** A correction, validated, with `reportedAt` normalized and `fields` copied; throws `invalid_request`. */
export function validCorrection(op: string, input: FactCorrectionInsert): FactCorrectionInsert {
  const parsed = CorrectionInsert.safeParse(input);
  if (!parsed.success) refuse(op, "correction", parsed.error);
  return { ...parsed.data, fields: [...parsed.data.fields], reportedAt: new Date(parsed.data.reportedAt).toISOString() };
}

/**
 * A resolution act, validated, with `resolvedAt` normalized and
 * `verifiedSource` present only when given; throws `invalid_request`.
 */
export function validResolveAct(op: string, act: FactCorrectionResolveAct): FactCorrectionResolveAct {
  const parsed = ResolveAct.safeParse(act);
  if (!parsed.success) refuse(op, "resolution", parsed.error);
  const { verifiedSource, ...rest } = parsed.data;
  return { ...rest, resolvedAt: new Date(rest.resolvedAt).toISOString(), ...(verifiedSource === undefined ? {} : { verifiedSource }) };
}

/**
 * 0023's `fact_corrections_source_for_area` (compliance kk28): a source is
 * recorded only on a report that names practiceArea. Refused here, as
 * `invalid_request`, before any write, open or resolved alike: no state of
 * such a report could ever hold the source.
 */
export function refuseSourceOffArea(op: string, row: FactCorrectionRow, act: FactCorrectionResolveAct): void {
  if (act.verifiedSource !== undefined && !(row.fields as readonly string[]).includes("practiceArea")) {
    throw new DbError("invalid_request", op, {}, "A verified source is recorded only on a report that names the practice area.");
  }
}

/** Whether a stored resolution is this act (a replay), not a second one. The source is part of the act. */
export function sameResolveAct(row: FactCorrectionRow, act: FactCorrectionResolveAct): boolean {
  return (
    row.resolvedBy === act.resolvedBy &&
    row.resolution === act.resolution &&
    row.resolvedAt === act.resolvedAt &&
    (row.verifiedSource ?? null) === (act.verifiedSource ?? null)
  );
}

const FIELD_INDEX = new Map<string, number>(FACT_CONFIRM_FIELDS.map((key, i) => [key, i]));
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** `listBySlug`'s order for attestations, shared so both implementations agree. */
export function byAttestationOrder(a: FactAttestationRow, b: FactAttestationRow): number {
  return (
    byText(a.createdAt, b.createdAt) ||
    byText(a.confirmationId, b.confirmationId) ||
    (FIELD_INDEX.get(a.field) ?? 0) - (FIELD_INDEX.get(b.field) ?? 0) ||
    byText(a.id, b.id)
  );
}

/** `listBySlug`'s order for corrections. */
export function byCorrectionOrder(a: FactCorrectionRow, b: FactCorrectionRow): number {
  return byText(a.reportedAt, b.reportedAt) || byText(a.id, b.id);
}

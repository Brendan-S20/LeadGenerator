import { DbError } from "./errors";
import { isValidInstant } from "./rules";
import type { FactEditInsert, FactEditSource, FactEditStage } from "./types";

/**
 * `fact_edits` (0040, issue #99, ADR-0039): the operator's recorded fact
 * edits. The field list, stages and sources are mirrored in the migration and
 * pinned by `fact-edits-migration.test.ts`. A row names facts, never values.
 */

export const FACT_EDITS_TABLE = "fact_edits";

/**
 * Facts an operator may edit at any stage: what a business publishes about
 * itself, so a public source can carry them before a claim.
 */
export const PUBLIC_EDIT_FIELDS = [
  "phone",
  "email",
  "street",
  "city",
  "region",
  "postalCode",
  "serviceArea",
  "hours",
  "services",
  "description",
  "yearFounded",
  "licenses",
] as const;

/**
 * Proof claims (docs/07 "Offers and capability claims", INV-9): only the owner
 * states these, so an operator edits them only after a claim, on the owner's
 * word, and the owner confirms the result.
 */
export const OWNER_ONLY_EDIT_FIELDS = [
  "insuranceLiability",
  "certifications",
  "warranty",
  "financing",
  "responsePromise",
  "diagnosticFee",
  "specialties",
  "brands",
  "differentiators",
] as const;

export const FACT_EDIT_FIELDS = [...PUBLIC_EDIT_FIELDS, ...OWNER_ONLY_EDIT_FIELDS] as const;
export type FactEditField = (typeof FACT_EDIT_FIELDS)[number];

export const FACT_EDIT_STAGES = ["pre_claim", "post_claim"] as const satisfies readonly FactEditStage[];

export const PRE_CLAIM_SOURCES = ["business_website", "public_registry", "business_request"] as const satisfies readonly FactEditSource[];
export const POST_CLAIM_SOURCES = ["owner_correction", "owner_change_request", "owner_contact"] as const satisfies readonly FactEditSource[];
export const FACT_EDIT_SOURCES = [...PRE_CLAIM_SOURCES, ...POST_CLAIM_SOURCES] as const;

export const FACT_EDIT_ACTOR_MAX = 128;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA256 = /^[0-9a-f]{64}$/;

export function isFactEditField(value: string): value is FactEditField {
  return (FACT_EDIT_FIELDS as readonly string[]).includes(value);
}

export function isFactEditSource(value: string): value is FactEditSource {
  return (FACT_EDIT_SOURCES as readonly string[]).includes(value);
}

/** The sources a stage admits, as 0040's stage check holds them. */
export function sourcesFor(stage: FactEditStage): readonly FactEditSource[] {
  return stage === "pre_claim" ? PRE_CLAIM_SOURCES : POST_CLAIM_SOURCES;
}

export function validFactEditId(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

function actor(op: string, value: unknown, field: string): string {
  if (typeof value !== "string") throw new DbError("invalid_request", op, {}, `${field} must be text.`);
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > FACT_EDIT_ACTOR_MAX || trimmed.includes("\0")) {
    throw new DbError("invalid_request", op, {}, `${field} is outside its allowed length.`);
  }
  return trimmed;
}

/** Every rule 0040's CHECKs hold, before a backend sees the row. */
export function validFactEditInsert(op: string, input: FactEditInsert): FactEditInsert {
  const bad = (message: string) => new DbError("invalid_request", op, {}, message);
  if (!(FACT_EDIT_STAGES as readonly string[]).includes(input.stage)) throw bad("stage is not allowed.");
  if (!isFactEditSource(input.source)) throw bad("source is not allowed.");
  if (!(sourcesFor(input.stage) as readonly string[]).includes(input.source)) throw bad("source does not fit the stage.");
  if (!Array.isArray(input.fields) || input.fields.length < 1 || input.fields.length > FACT_EDIT_FIELDS.length) {
    throw bad("fields must name at least one fact.");
  }
  if (new Set(input.fields).size !== input.fields.length || input.fields.some((f) => !isFactEditField(f))) {
    throw bad("fields are not editable facts.");
  }
  if (!SHA256.test(input.factsBefore) || !SHA256.test(input.factsAfter)) throw bad("digests must be sha256.");
  if (input.factsBefore === input.factsAfter) throw bad("an edit changes the facts.");
  if (input.correctionId !== null && !UUID.test(input.correctionId)) throw bad("correctionId is not a uuid.");
  if (input.changeRequestId !== null && !UUID.test(input.changeRequestId)) throw bad("changeRequestId is not a uuid.");
  if (input.stage === "pre_claim" && (input.correctionId !== null || input.changeRequestId !== null)) {
    throw bad("an edit before a claim names no report or change request.");
  }
  if (input.source === "owner_correction" && input.correctionId === null) throw bad("owner_correction names the report.");
  if (input.source === "owner_change_request" && input.changeRequestId === null) throw bad("owner_change_request names the request.");
  const createdAt = input.createdAt instanceof Date ? input.createdAt : null;
  if (!createdAt || !isValidInstant(createdAt)) throw bad("createdAt must be a valid instant.");
  return {
    operatorId: actor(op, input.operatorId, "operatorId"),
    operatorName: actor(op, input.operatorName, "operatorName"),
    stage: input.stage,
    source: input.source,
    fields: [...input.fields],
    factsBefore: input.factsBefore,
    factsAfter: input.factsAfter,
    correctionId: input.correctionId,
    changeRequestId: input.changeRequestId,
    createdAt,
  };
}

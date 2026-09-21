import { z } from "zod";
import {
  CONFIRM_FIELDS,
  FACT_KEY_ENUM,
  REQUIRED_KEYS,
  type FactKey,
} from "./fields";
import { buildAttestation, type FactAttestation } from "./attestation";
import type { IdentitySuggestion } from "./places-port";

/**
 * CONFIRM's output. Validated JSON the pipeline can consume in place of a
 * `business_facts` row, and a `fact_attestations` array in place of the
 * ledger table. Phase 2 writes both to Postgres inside one transaction; this
 * shape is what that write will look like. THIS IS THE LICENSING BOUNDARY
 * (docs/02-architecture.md): a published site renders from a record shaped
 * like this and from nothing upstream of it.
 */

export const FactAttestationSchema = z.object({
  field: z.enum(FACT_KEY_ENUM),
  provenance: z.enum(["typed", "adopted_from_suggestion"]),
  suggestionShown: z.boolean(),
  suggestionMatch: z.enum(["matched", "differed", "no_suggestion_shown"]),
  confirmedValueSha256: z.string().regex(/^[0-9a-f]{64}$/, "must be a sha-256 hex digest"),
  attestationWording: z.string().min(1),
  timestamp: z.string().datetime(),
  actor: z.string().nullable(),
});

export const ConfirmedFactsRecordSchema = z.object({
  id: z.string().min(1),
  placeId: z.string().nullable(),
  facts: z.record(z.string().min(1)),
  attestations: z.array(FactAttestationSchema).min(1),
  attestedAt: z.string().datetime(),
});

export type ConfirmedFactsRecord = z.infer<typeof ConfirmedFactsRecordSchema>;

/** One field as submitted by the form, already read out of `FormData`. */
export interface RawFieldSubmission {
  readonly key: FactKey;
  readonly value: string;
  readonly adopted: boolean;
}

export interface ConfirmSubmissionInput {
  readonly placeId: string | null;
  readonly attested: boolean;
  readonly fields: readonly RawFieldSubmission[];
  readonly actor?: string | null;
}

export type ConfirmSubmissionResult =
  | { ok: true; record: ConfirmedFactsRecord }
  | { ok: false; reason: "not_attested" | "no_values" | "missing_required" | "invalid"; detail?: string };

/**
 * Builds and validates the confirmed-facts record from a raw submission.
 *
 * Refuses, rather than emitting a partial record, in three cases: the
 * attestation was not given, every field is empty (nothing typed and nothing
 * adopted), or a required field (currently just the business name) is empty.
 * A feature that cannot supply these is wrong, not the gate.
 */
export async function processConfirmSubmission(
  input: ConfirmSubmissionInput,
  suggestion: IdentitySuggestion | null,
  opts: { now?: Date; id?: () => string } = {},
): Promise<ConfirmSubmissionResult> {
  if (!input.attested) return { ok: false, reason: "not_attested" };

  const nonEmpty = input.fields.filter((f) => f.value.trim() !== "");
  if (nonEmpty.length === 0) return { ok: false, reason: "no_values" };

  const presentKeys = new Set(nonEmpty.map((f) => f.key));
  const missing = REQUIRED_KEYS.filter((k) => !presentKeys.has(k));
  if (missing.length > 0) {
    return { ok: false, reason: "missing_required", detail: missing.join(", ") };
  }

  const facts: Partial<Record<FactKey, string>> = {};
  const attestations: FactAttestation[] = [];
  for (const f of nonEmpty) {
    const value = f.value.trim();
    facts[f.key] = value;
    attestations.push(
      await buildAttestation({
        field: f.key,
        confirmedValue: value,
        provenance: f.adopted ? "adopted_from_suggestion" : "typed",
        suggestion,
        now: opts.now,
        actor: input.actor ?? null,
      }),
    );
  }

  const record = {
    id: (opts.id ?? defaultId)(),
    placeId: input.placeId,
    facts,
    attestations,
    attestedAt: (opts.now ?? new Date()).toISOString(),
  };

  const parsed = ConfirmedFactsRecordSchema.safeParse(record);
  if (!parsed.success) {
    return { ok: false, reason: "invalid", detail: parsed.error.message };
  }
  return { ok: true, record: parsed.data };
}

function defaultId(): string {
  return crypto.randomUUID();
}

/** All keys CONFIRM_FIELDS declares, for callers building a fields[] array. */
export const ALL_CONFIRM_KEYS: readonly FactKey[] = CONFIRM_FIELDS.map((f) => f.key);

/**
 * `factAttestations` and `factCorrections` on the live adapter (migration
 * 0021, L10-kk2). Built by `postgresDb` with its own helpers, so the same
 * logging (op and time only), error mapping, row parsing and paging apply.
 *
 * All or none. A confirmation is ONE PostgREST request: a bulk POST of every
 * row, which PostgREST executes as a single INSERT statement inside one
 * transaction. A row that breaks a CHECK, the foreign key or a trigger aborts
 * the statement and nothing lands. Not an RPC: no function to migrate, and
 * the statement is already the unit of atomicity. The ids are minted here and
 * the POST carries `resolution=ignore-duplicates` on the primary key, which
 * makes it repeat safe for the fetch layer's retry on 429 and 5xx: a replay
 * of a request whose first attempt landed inserts nothing, and the adapter
 * then confirms every id is present for this tenant before it resolves.
 * `ON CONFLICT DO NOTHING` needs only INSERT, which is all 0021 grants.
 *
 * Tenant isolation (ADR-0017): writes resolve the tenant from the slug and
 * write that id; reads join `tenants!inner(slug)` on the slug; the resolve
 * update filters on id AND tenant AND `resolved_at is null`, so another
 * tenant's id matches nothing and reads as `not_found`.
 *
 * Proven on scratch Postgres with 0021 in `fact-confirm.pg.test.ts`.
 */

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { DbError } from "./errors";
import {
  byAttestationOrder,
  byCorrectionOrder,
  byOwnerEnteredOrder,
  FACT_ATTESTATIONS_TABLE,
  FACT_CORRECTIONS_TABLE,
  LOWER_UUID,
  refuseSourceOffArea,
  sameResolveAct,
  validConfirmation,
  validCorrection,
  validOwnerEntered,
  validResolveAct,
} from "./fact-confirm";
import type { PgHelpers } from "./photos-postgres";
import { SHA256_HEX } from "./rules";
import {
  FACT_CONFIRM_FIELDS,
  FACT_CORRECTION_RESOLUTIONS,
  FACT_CORRECTION_STORED_SOURCES,
  OWNER_ENTERED_FACT_FIELDS,
  currentVerifiedSource,
  type FactAttestationRow,
  type FactAttestationsTable,
  type FactCorrectionRow,
  type FactCorrectionsTable,
  type OwnerEnteredFactRow,
  type OwnerEnteredFactsTable,
} from "./types";

const Timestamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");
const iso = (s: string) => new Date(s).toISOString();
const isoOrNull = (s: string | null) => (s === null ? null : iso(s));
const IdRow = z.object({ id: z.string() });
const Slug = z.object({ tenants: z.object({ slug: z.string() }) });

const ATTESTATION_COLS =
  "id, field, provenance, suggestion_shown, suggestion_match, confirmed_value_sha256, attestation_wording, actor, created_at, facts_version, confirmation_id";

/**
 * A confirmation row as this path writes it. Strict on the literals: a row
 * that carries a fact version and any other provenance was not written here,
 * and a ledger row that does not parse fails the read rather than being
 * skipped (a skipped row could be the one a gate depends on).
 */
const AttestationRaw = z.object({
  id: z.string().regex(LOWER_UUID),
  field: z.enum(FACT_CONFIRM_FIELDS),
  provenance: z.literal("operator"),
  suggestion_shown: z.literal(false),
  suggestion_match: z.literal("no_suggestion_shown"),
  confirmed_value_sha256: z.string().regex(SHA256_HEX),
  attestation_wording: z.string().min(1),
  actor: z.string().min(1),
  created_at: Timestamp,
  facts_version: z.string().regex(SHA256_HEX),
  confirmation_id: z.string().regex(LOWER_UUID),
});

function toAttestation(raw: z.infer<typeof AttestationRaw>): FactAttestationRow {
  return {
    id: raw.id,
    confirmationId: raw.confirmation_id,
    factsVersion: raw.facts_version,
    field: raw.field,
    provenance: raw.provenance,
    suggestionShown: raw.suggestion_shown,
    suggestionMatch: raw.suggestion_match,
    confirmedValueSha256: raw.confirmed_value_sha256,
    attestationWording: raw.attestation_wording,
    actor: raw.actor,
    createdAt: iso(raw.created_at),
  };
}

const OWNER_ENTERED_COLS = "id, field, provenance, suggestion_shown, suggestion_match, confirmed_value_sha256, attestation_wording, actor, created_at";

/** Issue #227: an owner-typed row, strict on the literals like a confirmation row. */
const OwnerEnteredRaw = z.object({
  id: z.string().regex(LOWER_UUID),
  field: z.enum(OWNER_ENTERED_FACT_FIELDS),
  provenance: z.literal("typed"),
  suggestion_shown: z.literal(false),
  suggestion_match: z.literal("no_suggestion_shown"),
  confirmed_value_sha256: z.string().regex(SHA256_HEX),
  attestation_wording: z.string().min(1),
  actor: z.string().min(1),
  created_at: Timestamp,
});

function toOwnerEntered(raw: z.infer<typeof OwnerEnteredRaw>): OwnerEnteredFactRow {
  return {
    id: raw.id,
    field: raw.field,
    provenance: raw.provenance,
    suggestionShown: raw.suggestion_shown,
    suggestionMatch: raw.suggestion_match,
    confirmedValueSha256: raw.confirmed_value_sha256,
    attestationWording: raw.attestation_wording,
    actor: raw.actor,
    createdAt: iso(raw.created_at),
  };
}

/** `verified_source` is 0023's: this adapter needs 0023 applied before it serves a read. */
const CORRECTION_COLS = "id, facts_version, fields, note, reported_by, reported_at, resolved_at, resolved_by, resolution, verified_source";

const CorrectionRaw = z.object({
  id: z.string().regex(LOWER_UUID),
  facts_version: z.string().regex(SHA256_HEX),
  fields: z.array(z.enum(FACT_CONFIRM_FIELDS)),
  note: z.string(),
  reported_by: z.string().min(1),
  reported_at: Timestamp,
  resolved_at: Timestamp.nullable(),
  resolved_by: z.string().nullable(),
  resolution: z.enum(FACT_CORRECTION_RESOLUTIONS).nullable(),
  // 0031: a row stored before it may carry a legacy Michigan name; it reads as the current name.
  verified_source: z.enum(FACT_CORRECTION_STORED_SOURCES).nullable(),
});

function toCorrection(raw: z.infer<typeof CorrectionRaw>): FactCorrectionRow {
  return {
    id: raw.id,
    factsVersion: raw.facts_version,
    fields: raw.fields,
    note: raw.note,
    reportedBy: raw.reported_by,
    reportedAt: iso(raw.reported_at),
    resolvedAt: isoOrNull(raw.resolved_at),
    resolvedBy: raw.resolved_by,
    resolution: raw.resolution,
    ...(raw.verified_source === null ? {} : { verifiedSource: currentVerifiedSource(raw.verified_source) }),
  };
}

export function postgresFactConfirmTables(h: PgHelpers): {
  factAttestations: FactAttestationsTable;
  factCorrections: FactCorrectionsTable;
  ownerEnteredFacts: OwnerEnteredFactsTable;
} {
  const { client, run, rows, one, pageAll, tenantIdFor } = h;

  async function correctionById(op: string, tenantId: string, id: string): Promise<FactCorrectionRow | null> {
    const raw = await one(
      op,
      CorrectionRaw,
      client.from(FACT_CORRECTIONS_TABLE).select(CORRECTION_COLS).eq("id", id).eq("tenant_id", tenantId).maybeSingle(),
    );
    return raw ? toCorrection(raw) : null;
  }

  return {
    factAttestations: {
      insertConfirmation: (slug, input) =>
        run("factAttestations.insertConfirmation", async () => {
          const op = "factAttestations.insertConfirmation";
          const confirmation = validConfirmation(op, input);
          const tenantId = await tenantIdFor(op, slug);
          const records = confirmation.map((row) => ({
            id: randomUUID(),
            tenant_id: tenantId,
            field: row.field,
            provenance: row.provenance,
            suggestion_shown: row.suggestionShown,
            suggestion_match: row.suggestionMatch,
            confirmed_value_sha256: row.confirmedValueSha256,
            attestation_wording: row.attestationWording,
            actor: row.actor,
            created_at: row.createdAt,
            facts_version: row.factsVersion,
            confirmation_id: row.confirmationId,
          }));
          const ids = new Set<string>(records.map((r) => r.id));
          const inserted = await rows(
            op,
            IdRow,
            client.from(FACT_ATTESTATIONS_TABLE).upsert(records, { onConflict: "id", ignoreDuplicates: true }).select("id"),
          );
          if (inserted.length === records.length && inserted.every((r) => ids.has(r.id))) return;
          if (inserted.length === 0) {
            // A replay whose first attempt landed: every id must be there, on this tenant.
            const landed = await rows(
              op,
              IdRow,
              client.from(FACT_ATTESTATIONS_TABLE).select("id").eq("tenant_id", tenantId).in("id", [...ids]),
            );
            if (landed.length === records.length && landed.every((r) => ids.has(r.id))) return;
          }
          throw new DbError("malformed_response", op, {}, "The insert did not return exactly this confirmation's rows.");
        }),

      listBySlug: (slug) =>
        run("factAttestations.listBySlug", async () => {
          const raws = await pageAll("factAttestations.listBySlug", AttestationRaw.merge(Slug), (from, to) =>
            client
              .from(FACT_ATTESTATIONS_TABLE)
              .select(`${ATTESTATION_COLS}, tenants!inner(slug)`)
              .eq("tenants.slug", slug)
              .not("facts_version", "is", null)
              .order("created_at", { ascending: true })
              .order("id", { ascending: true })
              .range(from, to),
          );
          return raws.map(toAttestation).sort(byAttestationOrder);
        }),
    },

    // Issue #227: 0001's own row shape in the same table, provenance `typed`,
    // with no facts_version and no confirmation_id (0021's version group CHECK
    // admits both null), so `factAttestations.listBySlug` never reads one.
    ownerEnteredFacts: {
      insert: (slug, input) =>
        run("ownerEnteredFacts.insert", async () => {
          const op = "ownerEnteredFacts.insert";
          const entered = validOwnerEntered(op, input);
          const tenantId = await tenantIdFor(op, slug);
          const records = entered.map((row) => ({
            id: randomUUID(),
            tenant_id: tenantId,
            field: row.field,
            provenance: row.provenance,
            suggestion_shown: row.suggestionShown,
            suggestion_match: row.suggestionMatch,
            confirmed_value_sha256: row.confirmedValueSha256,
            attestation_wording: row.attestationWording,
            actor: row.actor,
            created_at: row.createdAt,
            facts_version: null,
            confirmation_id: null,
          }));
          const ids = new Set<string>(records.map((r) => r.id));
          const inserted = await rows(
            op,
            IdRow,
            client.from(FACT_ATTESTATIONS_TABLE).upsert(records, { onConflict: "id", ignoreDuplicates: true }).select("id"),
          );
          if (inserted.length === records.length && inserted.every((r) => ids.has(r.id))) return;
          if (inserted.length === 0) {
            const landed = await rows(
              op,
              IdRow,
              client.from(FACT_ATTESTATIONS_TABLE).select("id").eq("tenant_id", tenantId).in("id", [...ids]),
            );
            if (landed.length === records.length && landed.every((r) => ids.has(r.id))) return;
          }
          throw new DbError("malformed_response", op, {}, "The insert did not return exactly this save's rows.");
        }),

      listBySlug: (slug) =>
        run("ownerEnteredFacts.listBySlug", async () => {
          const raws = await pageAll("ownerEnteredFacts.listBySlug", OwnerEnteredRaw.merge(Slug), (from, to) =>
            client
              .from(FACT_ATTESTATIONS_TABLE)
              .select(`${OWNER_ENTERED_COLS}, tenants!inner(slug)`)
              .eq("tenants.slug", slug)
              .eq("provenance", "typed")
              .is("facts_version", null)
              .not("actor", "is", null)
              .in("field", [...OWNER_ENTERED_FACT_FIELDS])
              .order("created_at", { ascending: true })
              .order("id", { ascending: true })
              .range(from, to),
          );
          return raws.map(toOwnerEntered).sort(byOwnerEnteredOrder);
        }),
    },

    factCorrections: {
      insert: (slug, input) =>
        run("factCorrections.insert", async () => {
          const op = "factCorrections.insert";
          const correction = validCorrection(op, input);
          const tenantId = await tenantIdFor(op, slug);
          const id = randomUUID();
          const inserted = await rows(
            op,
            CorrectionRaw,
            client
              .from(FACT_CORRECTIONS_TABLE)
              .upsert(
                {
                  id,
                  tenant_id: tenantId,
                  facts_version: correction.factsVersion,
                  fields: correction.fields,
                  note: correction.note,
                  reported_by: correction.reportedBy,
                  reported_at: correction.reportedAt,
                },
                { onConflict: "id", ignoreDuplicates: true },
              )
              .select(CORRECTION_COLS),
          );
          const row = inserted[0] ? toCorrection(inserted[0]) : await correctionById(op, tenantId, id);
          if (!row || row.id !== id || inserted.length > 1) {
            throw new DbError("malformed_response", op, {}, "The insert did not return this correction.");
          }
          return row;
        }),

      listBySlug: (slug) =>
        run("factCorrections.listBySlug", async () => {
          const raws = await pageAll("factCorrections.listBySlug", CorrectionRaw.merge(Slug), (from, to) =>
            client
              .from(FACT_CORRECTIONS_TABLE)
              .select(`${CORRECTION_COLS}, tenants!inner(slug)`)
              .eq("tenants.slug", slug)
              .order("reported_at", { ascending: true })
              .order("id", { ascending: true })
              .range(from, to),
          );
          return raws.map(toCorrection).sort(byCorrectionOrder);
        }),

      resolve: (slug, id, input) =>
        run("factCorrections.resolve", async () => {
          const op = "factCorrections.resolve";
          const act = validResolveAct(op, input);
          if (typeof id !== "string" || !LOWER_UUID.test(id)) throw new DbError("not_found", op, {}, "No such correction for this tenant.");
          const tenantId = await tenantIdFor(op, slug);
          // An act with a source reads the report first: 0023 records a source
          // only on a report naming practiceArea, refused here before any
          // write. Fields never change after insert (0021's trigger), so the
          // read cannot go stale before the update. No extra request otherwise.
          if (act.verifiedSource !== undefined) {
            const before = await correctionById(op, tenantId, id);
            if (!before) throw new DbError("not_found", op, {}, "No such correction for this tenant.");
            refuseSourceOffArea(op, before, act);
          }
          // One conditional update: this id, this tenant, still open. 0021
          // grants update of exactly the three resolution columns, 0023 adds
          // verified_source, written here only when the act carries one, and
          // the trigger refuses a second resolution even if this filter were
          // wrong.
          const updated = await rows(
            op,
            CorrectionRaw,
            client
              .from(FACT_CORRECTIONS_TABLE)
              .update({
                resolved_at: act.resolvedAt,
                resolved_by: act.resolvedBy,
                resolution: act.resolution,
                ...(act.verifiedSource === undefined ? {} : { verified_source: act.verifiedSource }),
              })
              .eq("id", id)
              .eq("tenant_id", tenantId)
              .is("resolved_at", null)
              .select(CORRECTION_COLS),
          );
          if (updated.length > 1) throw new DbError("malformed_response", op, {}, "The update matched more than one correction.");
          if (updated[0]) return toCorrection(updated[0]);
          const current = await correctionById(op, tenantId, id);
          if (!current) throw new DbError("not_found", op, {}, "No such correction for this tenant.");
          if (current.resolvedAt === null) throw new DbError("malformed_response", op, {}, "The update matched nothing on an open correction.");
          if (sameResolveAct(current, act)) return current;
          throw new DbError("conflict", op, {}, "This correction is already resolved.");
        }),
    },
  };
}

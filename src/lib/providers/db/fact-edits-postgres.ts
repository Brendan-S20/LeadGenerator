import { z } from "zod";
import { DbError } from "./errors";
import { FACT_EDIT_SOURCES, FACT_EDIT_STAGES, FACT_EDITS_TABLE, validFactEditInsert } from "./fact-edits";
import type { PgHelpers } from "./photos-postgres";
import type { FactEditRow, FactEditsTable } from "./types";

const Timestamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");
const SHA256 = z.string().regex(/^[0-9a-f]{64}$/);

const FACT_EDIT_COLS =
  "id, operator_id, operator_name, stage, source, fields, facts_before, facts_after, correction_id, change_request_id, created_at, tenants!inner(slug)";

const FactEditRaw = z.object({
  id: z.string(),
  operator_id: z.string(),
  operator_name: z.string(),
  stage: z.enum(FACT_EDIT_STAGES),
  source: z.enum(FACT_EDIT_SOURCES),
  fields: z.array(z.string()).min(1),
  facts_before: SHA256,
  facts_after: SHA256,
  correction_id: z.string().nullable(),
  change_request_id: z.string().nullable(),
  created_at: Timestamp,
  tenants: z.object({ slug: z.string() }),
});

function toRow(raw: z.infer<typeof FactEditRaw>): FactEditRow {
  return {
    id: raw.id,
    slug: raw.tenants.slug,
    operatorId: raw.operator_id,
    operatorName: raw.operator_name,
    stage: raw.stage,
    source: raw.source,
    fields: raw.fields,
    factsBefore: raw.facts_before,
    factsAfter: raw.facts_after,
    correctionId: raw.correction_id,
    changeRequestId: raw.change_request_id,
    createdAt: new Date(raw.created_at).toISOString(),
  };
}

/** `fact_edits` (0040). Until 0040 is applied every call fails, and the edit with it, before any fact is written. */
export function postgresFactEdits(h: PgHelpers): FactEditsTable {
  const { client, run, rows, pageAll, tenantIdFor } = h;

  return {
    insert: (slug, input) =>
      run("factEdits.insert", async () => {
        const op = "factEdits.insert";
        const edit = validFactEditInsert(op, input);
        const tenantId = await tenantIdFor(op, slug);
        const inserted = await rows(
          op,
          FactEditRaw,
          client
            .from(FACT_EDITS_TABLE)
            .insert({
              tenant_id: tenantId,
              operator_id: edit.operatorId,
              operator_name: edit.operatorName,
              stage: edit.stage,
              source: edit.source,
              fields: [...edit.fields],
              facts_before: edit.factsBefore,
              facts_after: edit.factsAfter,
              correction_id: edit.correctionId,
              change_request_id: edit.changeRequestId,
              created_at: edit.createdAt.toISOString(),
            })
            .select(FACT_EDIT_COLS),
        );
        const row = inserted[0];
        if (!row) throw new DbError("malformed_response", op, {}, "Insert returned no row.");
        return toRow(row);
      }),

    listBySlug: (slug) =>
      run("factEdits.listBySlug", async () => {
        const op = "factEdits.listBySlug";
        let tenantId: string;
        try {
          tenantId = await tenantIdFor(op, slug);
        } catch (error) {
          if (error instanceof DbError && error.kind === "not_found") return [];
          throw error;
        }
        const raws = await pageAll(op, FactEditRaw, (from, to) =>
          client
            .from(FACT_EDITS_TABLE)
            .select(FACT_EDIT_COLS)
            .eq("tenant_id", tenantId)
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to),
        );
        return raws.map(toRow);
      }),
  };
}

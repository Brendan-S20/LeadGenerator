import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { selectDataBackend, storeDb, type DataBackend } from "@/app/_lib/data-backend";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import { defaultAttestationsRoot } from "@/app/_lib/sites/attestations";
import { FACT_EDIT_FIELDS, FACT_EDIT_SOURCES, FACT_EDIT_STAGES, validFactEditInsert } from "@/lib/providers/db/fact-edits";
import { DbError } from "@/lib/providers/db/errors";
import type { FactEditRow, FactEditsTable } from "@/lib/providers/db/types";

/**
 * The fact edit ledger (issue #99, ADR-0039), per `DATA_BACKEND`:
 *   - postgres: `fact_edits` (0040) through `Db.factEdits`.
 *   - files: `<facts root>/<slug>/edits.jsonl`, append-only JSON lines, beside
 *     the owner's `attestations.jsonl` and `corrections.jsonl`. A line that
 *     does not parse is never skipped: the read throws.
 * Both refuse a sample slug (SG1) and run 0040's row rules before a write.
 */

const BACKEND = selectDataBackend();
const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

const EditLine = z
  .object({
    id: z.string().uuid(),
    operatorId: z.string().min(1),
    operatorName: z.string().min(1),
    stage: z.enum(FACT_EDIT_STAGES),
    source: z.enum(FACT_EDIT_SOURCES),
    fields: z.array(z.enum(FACT_EDIT_FIELDS)).min(1),
    factsBefore: z.string().regex(/^[0-9a-f]{64}$/),
    factsAfter: z.string().regex(/^[0-9a-f]{64}$/),
    correctionId: z.string().uuid().nullable(),
    changeRequestId: z.string().uuid().nullable(),
    createdAt: z.string().datetime(),
  })
  .strict();

export function filesFactEdits(root: string = defaultAttestationsRoot()): FactEditsTable {
  const file = (slug: string) => {
    if (!SLUG.test(slug)) throw new DbError("invalid_request", "factEdits", {}, "Not a tenant slug.");
    return join(root, slug, "edits.jsonl");
  };
  const read = (slug: string): FactEditRow[] => {
    const path = file(slug);
    if (!existsSync(path)) return [];
    const out: FactEditRow[] = [];
    for (const line of readFileSync(path, "utf8").split("\n")) {
      if (line.trim() === "") continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        throw new DbError("malformed_response", "factEdits.listBySlug", {}, "An unreadable ledger line.");
      }
      const result = EditLine.safeParse(parsed);
      if (!result.success) throw new DbError("malformed_response", "factEdits.listBySlug", {}, "A ledger line is not this ledger's shape.");
      out.push({ ...result.data, slug });
    }
    return out;
  };
  return {
    async insert(slug, input) {
      const edit = validFactEditInsert("factEdits.insert", input);
      const line = EditLine.parse({ id: randomUUID(), ...edit, fields: [...edit.fields], createdAt: edit.createdAt.toISOString() });
      const path = file(slug);
      mkdirSync(join(path, ".."), { recursive: true });
      appendFileSync(path, `${JSON.stringify(line)}\n`, "utf8");
      return { ...line, slug };
    },
    async listBySlug(slug) {
      return read(slug).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || (a.id < b.id ? 1 : -1));
    },
  };
}

function guarded(inner: FactEditsTable): FactEditsTable {
  return {
    async insert(slug, input) {
      refuseSampleTenant(slug, "tenant_store");
      return inner.insert(slug, input);
    },
    listBySlug: (slug) => inner.listBySlug(slug),
  };
}

let installed: FactEditsTable | null = null;

/** Tests only: replace the ledger, or null to restore the backend's. */
export function installFactEditsForTests(table: FactEditsTable | null): void {
  installed = table;
}

export function factEditStore(backend: DataBackend = BACKEND): FactEditsTable {
  if (installed) return guarded(installed);
  return guarded(backend === "postgres" ? storeDb().factEdits : filesFactEdits());
}

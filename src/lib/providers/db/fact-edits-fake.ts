import { randomUUID } from "node:crypto";
import { DbError } from "./errors";
import { validFactEditInsert } from "./fact-edits";
import type { FactEditRow, FactEditsTable, TenantRow } from "./types";

export interface FakeFactEditsContext {
  tenantOrThrow(op: string, slug: string): TenantRow;
  tenantBySlug(slug: string): TenantRow | undefined;
  slugOf(tenantId: string): string;
  /** The tenant id of an owner report, or null. 0040's same-tenant rule. */
  correctionTenant(id: string): Promise<string | null>;
  /** The tenant id of a change request, or null. */
  changeRequestTenant(id: string): string | null;
}

interface FactEditRecord extends Omit<FactEditRow, "slug" | "createdAt"> {
  readonly tenantId: string;
  readonly createdAt: number;
}

export interface FakeFactEdits {
  readonly factEdits: FactEditsTable;
  count(): number;
  /** For the change request fake's link rule. */
  link(id: string): { tenantId: string; changeRequestId: string | null } | null;
}

export function fakeFactEdits(ctx: FakeFactEditsContext): FakeFactEdits {
  const rows: FactEditRecord[] = [];

  const toRow = (r: FactEditRecord): FactEditRow => ({
    id: r.id,
    slug: ctx.slugOf(r.tenantId),
    operatorId: r.operatorId,
    operatorName: r.operatorName,
    stage: r.stage,
    source: r.source,
    fields: [...r.fields],
    factsBefore: r.factsBefore,
    factsAfter: r.factsAfter,
    correctionId: r.correctionId,
    changeRequestId: r.changeRequestId,
    createdAt: new Date(r.createdAt).toISOString(),
  });

  return {
    count: () => rows.length,
    link: (id) => {
      const row = rows.find((r) => r.id === id);
      return row ? { tenantId: row.tenantId, changeRequestId: row.changeRequestId } : null;
    },
    factEdits: {
      async insert(slug, input) {
        const op = "factEdits.insert";
        const edit = validFactEditInsert(op, input);
        const tenant = ctx.tenantOrThrow(op, slug);
        if (edit.correctionId !== null && (await ctx.correctionTenant(edit.correctionId)) !== tenant.id) {
          throw new DbError("constraint", op, { code: "23514" }, "The report is not this tenant's.");
        }
        if (edit.changeRequestId !== null && ctx.changeRequestTenant(edit.changeRequestId) !== tenant.id) {
          throw new DbError("constraint", op, { code: "23514" }, "The change request is not this tenant's.");
        }
        const record: FactEditRecord = {
          id: randomUUID(),
          tenantId: tenant.id,
          operatorId: edit.operatorId,
          operatorName: edit.operatorName,
          stage: edit.stage,
          source: edit.source,
          fields: [...edit.fields],
          factsBefore: edit.factsBefore,
          factsAfter: edit.factsAfter,
          correctionId: edit.correctionId,
          changeRequestId: edit.changeRequestId,
          createdAt: edit.createdAt.getTime(),
        };
        rows.push(record);
        return toRow(record);
      },

      async listBySlug(slug) {
        const tenant = ctx.tenantBySlug(slug);
        if (!tenant) return [];
        return rows
          .filter((r) => r.tenantId === tenant.id)
          .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
          .map(toRow);
      },
    },
  };
}

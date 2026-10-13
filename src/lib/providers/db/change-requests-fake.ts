import { randomUUID } from "node:crypto";
import { DbError } from "./errors";
import type { ChangeRequestRow, ChangeRequestsTable, ChangeRequestStatus, TenantRow } from "./types";
import { validChangeRequestId, validChangeRequestInsert, validChangeRequestStatus } from "./change-requests";

export interface FakeChangeRequestsContext {
  tenantOrThrow(op: string, slug: string): TenantRow;
  tenantBySlug(slug: string): TenantRow | undefined;
  slugOf(tenantId: string): string;
}

interface ChangeRequestRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly requestedBy: string;
  readonly summary: string;
  readonly pagePath: string;
  readonly detail: string | null;
  readonly status: ChangeRequestStatus;
  readonly requestedAt: number;
  readonly statusChangedAt: number | null;
  readonly createdAt: number;
}

export interface FakeChangeRequests {
  readonly changeRequests: ChangeRequestsTable;
  count(): number;
}

export function fakeChangeRequests(ctx: FakeChangeRequestsContext, now: () => Date): FakeChangeRequests {
  let rows: ChangeRequestRecord[] = [];

  function toRow(record: ChangeRequestRecord): ChangeRequestRow {
    return {
      id: record.id,
      slug: ctx.slugOf(record.tenantId),
      requestedBy: record.requestedBy,
      summary: record.summary,
      pagePath: record.pagePath,
      detail: record.detail,
      status: record.status,
      requestedAt: new Date(record.requestedAt).toISOString(),
      statusChangedAt: record.statusChangedAt === null ? null : new Date(record.statusChangedAt).toISOString(),
      createdAt: new Date(record.createdAt).toISOString(),
    };
  }

  return {
    count: () => rows.length,
    changeRequests: {
      async insert(slug, input) {
        const op = "changeRequests.insert";
        const request = validChangeRequestInsert(op, input);
        const tenant = ctx.tenantOrThrow(op, slug);
        const record: ChangeRequestRecord = {
          id: randomUUID(),
          tenantId: tenant.id,
          requestedBy: request.requestedBy,
          summary: request.summary,
          pagePath: request.pagePath,
          detail: request.detail,
          status: "received",
          requestedAt: request.requestedAt.getTime(),
          statusChangedAt: null,
          createdAt: now().getTime(),
        };
        rows.push(record);
        return toRow(record);
      },

      async countForTenant(slug, range) {
        const tenant = ctx.tenantBySlug(slug);
        if (!tenant) return 0;
        const from = range.from.getTime();
        const to = range.to.getTime();
        return rows.filter((r) => r.tenantId === tenant.id && r.requestedAt >= from && r.requestedAt < to).length;
      },

      async listForTenant(slug) {
        const tenant = ctx.tenantBySlug(slug);
        if (!tenant) return [];
        return rows
          .filter((r) => r.tenantId === tenant.id)
          .sort((a, b) => b.requestedAt - a.requestedAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
          .map(toRow);
      },

      async listForOpsOpen() {
        return rows
          .filter((r) => r.status !== "done")
          .sort((a, b) => a.requestedAt - b.requestedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
          .map(toRow);
      },

      async updateStatus(slug, id, statusInput, at) {
        const op = "changeRequests.updateStatus";
        const status = validChangeRequestStatus(op, statusInput);
        if (!validChangeRequestId(id)) return false;
        const tenant = ctx.tenantBySlug(slug);
        if (!tenant) return false;
        const changedAt = at.getTime();
        if (Number.isNaN(changedAt)) throw new DbError("invalid_request", op, {}, "at must be a valid instant.");
        let hit = false;
        rows = rows.map((r) => {
          if (r.tenantId !== tenant.id || r.id !== id) return r;
          hit = true;
          return { ...r, status, statusChangedAt: changedAt };
        });
        return hit;
      },
    },
  };
}

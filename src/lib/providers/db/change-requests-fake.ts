import { randomUUID } from "node:crypto";
import { DbError } from "./errors";
import type { ChangeRequestRow, ChangeRequestsTable, ChangeRequestStatus, TenantRow } from "./types";
import { validChangeRequestId, validChangeRequestInsert, validChangeRequestStatus, validRecentLimit } from "./change-requests";

export interface FakeChangeRequestsContext {
  tenantOrThrow(op: string, slug: string): TenantRow;
  tenantBySlug(slug: string): TenantRow | undefined;
  slugOf(tenantId: string): string;
  /** 0040's link rule: the edit's tenant and the request it names, or null for no such edit. */
  editLink?(editId: string): { tenantId: string; changeRequestId: string | null } | null;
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
  readonly closedByEditId: string | null;
}

export interface FakeChangeRequests {
  readonly changeRequests: ChangeRequestsTable;
  count(): number;
  /** The tenant id of a request, or null: 0040's same-tenant rule for fact edits. */
  tenantOf(id: string): string | null;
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
      closedByEditId: record.closedByEditId,
    };
  }

  return {
    count: () => rows.length,
    tenantOf: (id) => rows.find((r) => r.id === id)?.tenantId ?? null,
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
          closedByEditId: null,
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

      async listForOpsRecentDone(limit) {
        const n = validRecentLimit("changeRequests.listForOpsRecentDone", limit);
        return rows
          .filter((r) => r.status === "done")
          .sort((a, b) => (b.statusChangedAt ?? 0) - (a.statusChangedAt ?? 0) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
          .slice(0, n)
          .map(toRow);
      },

      async updateStatus(slug, id, statusInput, at, closedByEditId = null) {
        const op = "changeRequests.updateStatus";
        const status = validChangeRequestStatus(op, statusInput);
        if (!validChangeRequestId(id)) return false;
        if (closedByEditId !== null && !validChangeRequestId(closedByEditId)) {
          throw new DbError("invalid_request", op, {}, "closedByEditId is not a uuid.");
        }
        const tenant = ctx.tenantBySlug(slug);
        if (!tenant) return false;
        const changedAt = at.getTime();
        if (Number.isNaN(changedAt)) throw new DbError("invalid_request", op, {}, "at must be a valid instant.");
        const current = rows.find((r) => r.tenantId === tenant.id && r.id === id);
        if (!current) return false;
        // 0040's trigger, mirrored: set once, with done, to an edit of this tenant naming this request.
        if (current.closedByEditId !== null && closedByEditId !== null && closedByEditId !== current.closedByEditId) {
          throw new DbError("constraint", op, { code: "23514" }, "The closing edit is set once.");
        }
        if (closedByEditId !== null && current.closedByEditId === null) {
          const link = ctx.editLink?.(closedByEditId) ?? null;
          if (status !== "done" || !link || link.tenantId !== tenant.id || link.changeRequestId !== id) {
            throw new DbError("constraint", op, { code: "23514" }, "The closing edit is not an edit of this tenant naming this request.");
          }
        }
        rows = rows.map((r) =>
          r === current ? { ...r, status, statusChangedAt: changedAt, closedByEditId: r.closedByEditId ?? closedByEditId } : r,
        );
        return true;
      },
    },
  };
}

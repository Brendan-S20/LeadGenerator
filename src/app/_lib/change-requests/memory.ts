import { randomUUID } from "node:crypto";
import type { ChangeRequestRow, ChangeRequestsTable, ChangeRequestStatus } from "@/lib/providers/db";
import { DbError } from "@/lib/providers/db/errors";
import { validChangeRequestId, validChangeRequestInsert, validChangeRequestStatus, validRecentLimit } from "@/lib/providers/db/change-requests";

interface MemoryRow {
  readonly id: string;
  readonly slug: string;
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

let rows: MemoryRow[] = [];
let installed: ChangeRequestsTable | null = null;

function toRow(row: MemoryRow): ChangeRequestRow {
  return {
    id: row.id,
    slug: row.slug,
    requestedBy: row.requestedBy,
    summary: row.summary,
    pagePath: row.pagePath,
    detail: row.detail,
    status: row.status,
    requestedAt: new Date(row.requestedAt).toISOString(),
    statusChangedAt: row.statusChangedAt === null ? null : new Date(row.statusChangedAt).toISOString(),
    createdAt: new Date(row.createdAt).toISOString(),
    closedByEditId: row.closedByEditId,
  };
}

const table: ChangeRequestsTable = {
  async insert(slug, input) {
    const request = validChangeRequestInsert("changeRequests.insert", input);
    const row: MemoryRow = {
      id: randomUUID(),
      slug,
      requestedBy: request.requestedBy,
      summary: request.summary,
      pagePath: request.pagePath,
      detail: request.detail,
      status: "received",
      requestedAt: request.requestedAt.getTime(),
      statusChangedAt: null,
      createdAt: Date.now(),
      closedByEditId: null,
    };
    rows.push(row);
    return toRow(row);
  },

  async countForTenant(slug, range) {
    const from = range.from.getTime();
    const to = range.to.getTime();
    return rows.filter((r) => r.slug === slug && r.requestedAt >= from && r.requestedAt < to).length;
  },

  async listForTenant(slug) {
    return rows
      .filter((r) => r.slug === slug)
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

  /**
   * The files backend holds 0040's set-once and done-only rules here; the
   * caller (`src/app/_lib/ops/change-requests.ts`) checks the edit is this
   * tenant's and names this request before it asks.
   */
  async updateStatus(slug, id, statusInput, at, closedByEditId = null) {
    const op = "changeRequests.updateStatus";
    const status = validChangeRequestStatus(op, statusInput);
    if (!validChangeRequestId(id)) return false;
    if (closedByEditId !== null && !validChangeRequestId(closedByEditId)) {
      throw new DbError("invalid_request", op, {}, "closedByEditId is not a uuid.");
    }
    const current = rows.find((r) => r.slug === slug && r.id === id);
    if (!current) return false;
    if (closedByEditId !== null && current.closedByEditId !== null && closedByEditId !== current.closedByEditId) {
      throw new DbError("constraint", op, { code: "23514" }, "The closing edit is set once.");
    }
    if (closedByEditId !== null && status !== "done") {
      throw new DbError("constraint", op, { code: "23514" }, "A closing edit is recorded only when the request is done.");
    }
    const changedAt = at.getTime();
    rows = rows.map((r) =>
      r === current ? { ...r, status, statusChangedAt: changedAt, closedByEditId: r.closedByEditId ?? closedByEditId } : r,
    );
    return true;
  },
};

export function memoryChangeRequests(): ChangeRequestsTable {
  return installed ?? table;
}

export function installMemoryChangeRequestsForTests(store: ChangeRequestsTable | null): void {
  installed = store;
  rows = [];
}

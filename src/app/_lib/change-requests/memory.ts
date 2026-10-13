import { randomUUID } from "node:crypto";
import type { ChangeRequestRow, ChangeRequestsTable, ChangeRequestStatus } from "@/lib/providers/db";
import { validChangeRequestId, validChangeRequestInsert, validChangeRequestStatus } from "@/lib/providers/db/change-requests";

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

  async updateStatus(slug, id, statusInput, at) {
    const status = validChangeRequestStatus("changeRequests.updateStatus", statusInput);
    if (!validChangeRequestId(id)) return false;
    const changedAt = at.getTime();
    let hit = false;
    rows = rows.map((r) => {
      if (r.slug !== slug || r.id !== id) return r;
      hit = true;
      return { ...r, status, statusChangedAt: changedAt };
    });
    return hit;
  },
};

export function memoryChangeRequests(): ChangeRequestsTable {
  return installed ?? table;
}

export function installMemoryChangeRequestsForTests(store: ChangeRequestsTable | null): void {
  installed = store;
  rows = [];
}

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { DbError } from "./errors";
import type { PgHelpers } from "./photos-postgres";
import {
  CHANGE_REQUESTS_TABLE,
  validChangeRequestId,
  validChangeRequestInsert,
  validChangeRequestStatus,
  validRecentLimit,
} from "./change-requests";
import type { ChangeRequestRow, ChangeRequestsTable } from "./types";

const Timestamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");
const iso = (s: string) => new Date(s).toISOString();
const isoOrNull = (s: string | null) => (s === null ? null : iso(s));
const IdRow = z.object({ id: z.string() });

const CHANGE_REQUEST_COLS =
  "id, requested_by, summary, page_path, detail, status, requested_at, status_changed_at, created_at, closed_by_edit_id, tenants!inner(slug)";

const ChangeRequestRaw = z.object({
  id: z.string(),
  requested_by: z.string(),
  summary: z.string(),
  page_path: z.string(),
  detail: z.string().nullable(),
  status: z.enum(["received", "in_progress", "done"]),
  requested_at: Timestamp,
  status_changed_at: Timestamp.nullable(),
  created_at: Timestamp,
  closed_by_edit_id: z.string().nullable(),
  tenants: z.object({ slug: z.string() }),
});

type CountResult = { count?: number | null };

function toRow(raw: z.infer<typeof ChangeRequestRaw>): ChangeRequestRow {
  return {
    id: raw.id,
    slug: raw.tenants.slug,
    requestedBy: raw.requested_by,
    summary: raw.summary,
    pagePath: raw.page_path,
    detail: raw.detail,
    status: raw.status,
    requestedAt: iso(raw.requested_at),
    statusChangedAt: isoOrNull(raw.status_changed_at),
    createdAt: iso(raw.created_at),
    closedByEditId: raw.closed_by_edit_id,
  };
}

export function postgresChangeRequests(h: PgHelpers): ChangeRequestsTable {
  const { client, run, exec, rows, pageAll, tenantIdFor } = h;

  async function tenantIdOrNull(op: string, slug: string): Promise<string | null> {
    try {
      return await tenantIdFor(op, slug);
    } catch (error) {
      if (error instanceof DbError && error.kind === "not_found") return null;
      throw error;
    }
  }

  function countOf(op: string, result: CountResult): number {
    if (typeof result.count !== "number" || !Number.isInteger(result.count) || result.count < 0) {
      throw new DbError("malformed_response", op, {}, "No count in the response.");
    }
    return result.count;
  }

  const headCount = () => client.from(CHANGE_REQUESTS_TABLE).select("id", { count: "exact", head: true });

  return {
    insert: (slug, input) =>
      run("changeRequests.insert", async () => {
        const op = "changeRequests.insert";
        const request = validChangeRequestInsert(op, input);
        const tenantId = await tenantIdFor(op, slug);
        const id = randomUUID();
        const inserted = await rows(
          op,
          ChangeRequestRaw,
          client
            .from(CHANGE_REQUESTS_TABLE)
            .upsert(
              {
                id,
                tenant_id: tenantId,
                requested_by: request.requestedBy,
                summary: request.summary,
                page_path: request.pagePath,
                detail: request.detail,
                requested_at: request.requestedAt.toISOString(),
              },
              { onConflict: "id", ignoreDuplicates: true },
            )
            .select(CHANGE_REQUEST_COLS),
        );
        const row = inserted[0];
        if (!row) throw new DbError("malformed_response", op, {}, "Insert returned no row.");
        return toRow(row);
      }),

    countForTenant: (slug, range) =>
      run("changeRequests.countForTenant", async () => {
        const op = "changeRequests.countForTenant";
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return 0;
        const from = range.from.toISOString();
        const to = range.to.toISOString();
        return countOf(op, await exec(op, headCount().eq("tenant_id", tenantId).gte("requested_at", from).lt("requested_at", to)));
      }),

    listForTenant: (slug) =>
      run("changeRequests.listForTenant", async () => {
        const op = "changeRequests.listForTenant";
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return [];
        const raws = await pageAll(op, ChangeRequestRaw, (from, to) =>
          client
            .from(CHANGE_REQUESTS_TABLE)
            .select(CHANGE_REQUEST_COLS)
            .eq("tenant_id", tenantId)
            .order("requested_at", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to),
        );
        return raws.map(toRow);
      }),

    listForOpsOpen: () =>
      run("changeRequests.listForOpsOpen", async () => {
        const op = "changeRequests.listForOpsOpen";
        const raws = await pageAll(op, ChangeRequestRaw, (from, to) =>
          client
            .from(CHANGE_REQUESTS_TABLE)
            .select(CHANGE_REQUEST_COLS)
            .in("status", ["received", "in_progress"])
            .order("requested_at", { ascending: true })
            .order("id", { ascending: true })
            .range(from, to),
        );
        return raws.map(toRow);
      }),

    listForOpsRecentDone: (limit) =>
      run("changeRequests.listForOpsRecentDone", async () => {
        const op = "changeRequests.listForOpsRecentDone";
        const n = validRecentLimit(op, limit);
        const raws = await rows(
          op,
          ChangeRequestRaw,
          client
            .from(CHANGE_REQUESTS_TABLE)
            .select(CHANGE_REQUEST_COLS)
            .eq("status", "done")
            .order("status_changed_at", { ascending: false })
            .order("id", { ascending: false })
            .limit(n),
        );
        return raws.map(toRow);
      }),

    updateStatus: (slug, id, statusInput, at, closedByEditId = null) =>
      run("changeRequests.updateStatus", async () => {
        const op = "changeRequests.updateStatus";
        const status = validChangeRequestStatus(op, statusInput);
        if (!validChangeRequestId(id)) return false;
        if (closedByEditId !== null && !validChangeRequestId(closedByEditId)) {
          throw new DbError("invalid_request", op, {}, "closedByEditId is not a uuid.");
        }
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return false;
        const changedAt = at.toISOString();
        const updated = await rows(
          op,
          IdRow,
          client
            .from(CHANGE_REQUESTS_TABLE)
            // 0040's trigger holds the link rules; the column is sent only when set, so a status move never clears it.
            .update(closedByEditId === null ? { status, status_changed_at: changedAt } : { status, status_changed_at: changedAt, closed_by_edit_id: closedByEditId })
            .eq("id", id)
            .eq("tenant_id", tenantId)
            .select("id"),
        );
        return updated.length === 1;
      }),
  };
}

import { z } from "zod";
import { DbError } from "./errors";
import type { PgHelpers } from "./photos-postgres";
import { compareTakedownRows, TAKEDOWN_RELATIONSHIPS, TAKEDOWN_REQUESTS_TABLE, TAKEDOWN_RESOLUTIONS, TAKEDOWN_SCOPES, validTakedownRequest, validTakedownResolve } from "./takedown-requests";
import type { TakedownRelationship, TakedownRequestRow, TakedownRequestsTable, TakedownResolution, TakedownScope } from "./types";

const Timestamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");

const COLS = "id, requester_name, requester_email, relationship, message, received_at, resolved_at, resolved_by, resolution, scope, target, media_id, tenants!inner(slug)";

const Raw = z.object({
  id: z.string(),
  requester_name: z.string(),
  requester_email: z.string(),
  relationship: z.enum(TAKEDOWN_RELATIONSHIPS as [TakedownRelationship, ...TakedownRelationship[]]),
  message: z.string().nullable(),
  received_at: Timestamp,
  resolved_at: Timestamp.nullable(),
  resolved_by: z.string().nullable(),
  resolution: z.enum(TAKEDOWN_RESOLUTIONS as [TakedownResolution, ...TakedownResolution[]]).nullable(),
  scope: z.enum(TAKEDOWN_SCOPES as [TakedownScope, ...TakedownScope[]]),
  target: z.string().nullable(),
  media_id: z.string().nullable(),
  tenants: z.object({ slug: z.string() }),
});

const IdRow = z.object({ id: z.string() });

const LOWER_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function toRow(raw: z.infer<typeof Raw>): TakedownRequestRow {
  return {
    id: raw.id,
    slug: raw.tenants.slug,
    requesterName: raw.requester_name,
    requesterEmail: raw.requester_email,
    relationship: raw.relationship,
    message: raw.message,
    receivedAt: new Date(raw.received_at).toISOString(),
    resolvedAt: raw.resolved_at === null ? null : new Date(raw.resolved_at).toISOString(),
    resolvedBy: raw.resolved_by,
    resolution: raw.resolution,
    scope: raw.scope,
    target: raw.target,
    mediaId: raw.media_id,
  };
}

export function postgresTakedownRequests(h: PgHelpers): TakedownRequestsTable {
  const { client, run, rows, pageAll, tenantIdFor } = h;

  return {
    insert: (slug, input) =>
      run("takedownRequests.insert", async () => {
        const op = "takedownRequests.insert";
        const v = validTakedownRequest(op, input);
        const tenantId = await tenantIdFor(op, slug);
        const written = await rows(
          op,
          Raw,
          client
            .from(TAKEDOWN_REQUESTS_TABLE)
            .insert({
              tenant_id: tenantId,
              requester_name: v.requesterName,
              requester_email: v.requesterEmail,
              relationship: v.relationship,
              message: v.message,
              received_at: v.at.toISOString(),
              scope: v.scope ?? "site",
              target: v.target ?? null,
              media_id: v.mediaId ?? null,
            })
            .select(COLS),
        );
        const row = written[0];
        if (!row) throw new DbError("malformed_response", op, {}, "Insert returned no row.");
        return toRow(row);
      }),

    resolveOpenForTenant: (slug, input) =>
      run("takedownRequests.resolveOpenForTenant", async () => {
        const op = "takedownRequests.resolveOpenForTenant";
        const v = validTakedownResolve(op, input);
        let tenantId: string;
        try {
          tenantId = await tenantIdFor(op, slug);
        } catch (error) {
          if (error instanceof DbError && error.kind === "not_found") return 0;
          throw error;
        }
        const closed = await rows(
          op,
          IdRow,
          client
            .from(TAKEDOWN_REQUESTS_TABLE)
            .update({ resolved_at: v.at.toISOString(), resolved_by: v.resolvedBy, resolution: v.resolution })
            .eq("tenant_id", tenantId)
            .is("resolved_at", null)
            .select("id"),
        );
        return closed.length;
      }),

    openCountForTenant: (slug) =>
      run("takedownRequests.openCountForTenant", async () => {
        const op = "takedownRequests.openCountForTenant";
        let tenantId: string;
        try {
          tenantId = await tenantIdFor(op, slug);
        } catch (error) {
          if (error instanceof DbError && error.kind === "not_found") return 0;
          throw error;
        }
        // Only the ids of open rows are read: no requester name, email or message.
        // Issue #257: whole-site requests only; a photo or text request never holds a publish or a resume.
        const open = await rows(op, IdRow, client.from(TAKEDOWN_REQUESTS_TABLE).select("id").eq("tenant_id", tenantId).eq("scope", "site").is("resolved_at", null));
        return open.length;
      }),

    resolveOne: (slug, id, input) =>
      run("takedownRequests.resolveOne", async () => {
        const op = "takedownRequests.resolveOne";
        const v = validTakedownResolve(op, input);
        if (!LOWER_UUID.test(id)) return false;
        let tenantId: string;
        try {
          tenantId = await tenantIdFor(op, slug);
        } catch (error) {
          if (error instanceof DbError && error.kind === "not_found") return false;
          throw error;
        }
        const closed = await rows(
          op,
          IdRow,
          client
            .from(TAKEDOWN_REQUESTS_TABLE)
            .update({ resolved_at: v.at.toISOString(), resolved_by: v.resolvedBy, resolution: v.resolution })
            .eq("tenant_id", tenantId)
            .eq("id", id)
            .is("resolved_at", null)
            .select("id"),
        );
        return closed.length === 1;
      }),

    listForOps: () =>
      run("takedownRequests.listForOps", async () => {
        const op = "takedownRequests.listForOps";
        const raws = await pageAll(op, Raw, (from, to) =>
          client.from(TAKEDOWN_REQUESTS_TABLE).select(COLS).order("received_at", { ascending: true }).order("id", { ascending: true }).range(from, to),
        );
        return raws.map(toRow).sort(compareTakedownRows);
      }),
  };
}

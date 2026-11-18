import { randomUUID } from "node:crypto";
import { compareTakedownRows, validTakedownRequest, validTakedownResolve } from "./takedown-requests";
import type { TakedownRequestRow, TakedownRequestsTable, TenantRow } from "./types";

export interface FakeTakedownContext {
  tenantOrThrow(op: string, slug: string): TenantRow;
  tenantBySlug(slug: string): TenantRow | undefined;
  slugOf(tenantId: string): string;
}

type Stored = Omit<TakedownRequestRow, "slug"> & { readonly tenantId: string };

/** `Db.takedownRequests` over one in-memory list, like 0039's table. */
export function fakeTakedownRequests(ctx: FakeTakedownContext): { takedownRequests: TakedownRequestsTable; count(): number } {
  let rows: Stored[] = [];
  const toRow = ({ tenantId, ...r }: Stored): TakedownRequestRow => ({ ...r, slug: ctx.slugOf(tenantId) });

  return {
    count: () => rows.length,
    takedownRequests: {
      async insert(slug, input) {
        const op = "takedownRequests.insert";
        const v = validTakedownRequest(op, input);
        const tenant = ctx.tenantOrThrow(op, slug);
        const stored: Stored = {
          id: randomUUID(),
          tenantId: tenant.id,
          requesterName: v.requesterName,
          requesterEmail: v.requesterEmail,
          relationship: v.relationship,
          message: v.message,
          receivedAt: v.at.toISOString(),
          resolvedAt: null,
          resolvedBy: null,
          resolution: null,
          scope: v.scope ?? "site",
          target: v.target ?? null,
          mediaId: v.mediaId ?? null,
        };
        rows.push(stored);
        return toRow(stored);
      },

      async resolveOpenForTenant(slug, input) {
        const v = validTakedownResolve("takedownRequests.resolveOpenForTenant", input);
        const tenant = ctx.tenantBySlug(slug);
        if (!tenant) return 0;
        let n = 0;
        rows = rows.map((r) => {
          if (r.tenantId !== tenant.id || r.resolvedAt !== null) return r;
          n += 1;
          return { ...r, resolvedAt: v.at.toISOString(), resolvedBy: v.resolvedBy, resolution: v.resolution };
        });
        return n;
      },

      async openCountForTenant(slug) {
        const tenant = ctx.tenantBySlug(slug);
        if (!tenant) return 0;
        return rows.filter((r) => r.tenantId === tenant.id && r.scope === "site" && r.resolvedAt === null).length;
      },

      async resolveOne(slug, id, input) {
        const v = validTakedownResolve("takedownRequests.resolveOne", input);
        const tenant = ctx.tenantBySlug(slug);
        if (!tenant) return false;
        let hit = false;
        rows = rows.map((r) => {
          if (r.id !== id || r.tenantId !== tenant.id || r.resolvedAt !== null) return r;
          hit = true;
          return { ...r, resolvedAt: v.at.toISOString(), resolvedBy: v.resolvedBy, resolution: v.resolution };
        });
        return hit;
      },

      async listForOps() {
        return rows.map(toRow).sort(compareTakedownRows);
      },
    },
  };
}

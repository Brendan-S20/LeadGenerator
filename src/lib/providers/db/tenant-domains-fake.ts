import { DbError } from "./errors";
import { validAction, validDomain, validRecords, validSsl, validStatus } from "./tenant-domains";
import type { TenantDomainEvent, TenantDomainRow, TenantDomainsTable, TenantRow } from "./types";

export interface FakeTenantDomainsContext {
  tenantOrThrow(op: string, slug: string): TenantRow;
  tenantBySlug(slug: string): TenantRow | undefined;
  slugOf(tenantId: string): string;
}

interface Rec {
  tenantId: string;
  row: Omit<TenantDomainRow, "slug">;
}

export function fakeTenantDomains(ctx: FakeTenantDomainsContext): { tenantDomains: TenantDomainsTable; count(): number } {
  const rows = new Map<string, Rec>();
  const events: { tenantId: string; event: TenantDomainEvent }[] = [];
  const toRow = (r: Rec): TenantDomainRow => ({ slug: ctx.slugOf(r.tenantId), ...r.row });

  return {
    count: () => rows.size,
    tenantDomains: {
      async getForTenant(slug) {
        const t = ctx.tenantBySlug(slug);
        const r = t ? rows.get(t.id) : undefined;
        return r ? toRow(r) : null;
      },
      async insert(slug, domain, at) {
        const op = "tenantDomains.insert";
        const d = validDomain(op, domain);
        const t = ctx.tenantOrThrow(op, slug);
        if (rows.has(t.id) || [...rows.values()].some((r) => r.row.domain === d)) {
          throw new DbError("conflict", op, { code: "23505" }, "domain or tenant already has a row.");
        }
        const rec: Rec = { tenantId: t.id, row: { domain: d, status: "pending", records: [], lastCheckedAt: null, verifiedAt: null, createdAt: at.toISOString(), ssl: null } };
        rows.set(t.id, rec);
        return toRow(rec);
      },
      async updateState(slug, domain, patch) {
        const op = "tenantDomains.updateState";
        const t = ctx.tenantBySlug(slug);
        const r = t ? rows.get(t.id) : undefined;
        if (!r || r.row.domain !== domain) return false;
        const status = validStatus(op, patch.status);
        r.row = {
          ...r.row,
          status,
          records: validRecords(op, patch.records),
          lastCheckedAt: patch.at.toISOString(),
          verifiedAt: status === "verified" ? (r.row.verifiedAt ?? patch.at.toISOString()) : r.row.verifiedAt,
          ssl: patch.ssl === undefined ? r.row.ssl : validSsl(op, patch.ssl),
        };
        return true;
      },
      async remove(slug, domain) {
        const t = ctx.tenantBySlug(slug);
        const r = t ? rows.get(t.id) : undefined;
        if (!t || !r || r.row.domain !== domain) return false;
        rows.delete(t.id);
        return true;
      },
      async logEvent(slug, event) {
        const op = "tenantDomains.logEvent";
        const t = ctx.tenantOrThrow(op, slug);
        validAction(op, event.action);
        events.push({ tenantId: t.id, event });
      },
      async countEventsSince(slug, action, since) {
        const t = ctx.tenantBySlug(slug);
        if (!t) return 0;
        return events.filter((e) => e.tenantId === t.id && e.event.action === action && e.event.at >= since).length;
      },
      async listForOps() {
        return [...rows.values()].map(toRow).sort((a, b) => a.slug.localeCompare(b.slug));
      },
    },
  };
}

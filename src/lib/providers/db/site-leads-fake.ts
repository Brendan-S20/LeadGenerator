/**
 * `siteLeads` on the fake (migration 0025). Same input rules as the postgres
 * adapter (`./site-leads`), same counts, same error kinds, same tenant keys.
 * `site-leads-contract.ts` runs one set of cases over both. Process-local:
 * the fake never serves the internet, and it writes nothing to disk.
 */

import { randomUUID } from "node:crypto";
import { validInstantArg, validSiteLead } from "./site-leads";
import type { SiteLeadsTable, TenantRow } from "./types";

export interface FakeSiteLeadsContext {
  tenantOrThrow(op: string, slug: string): TenantRow;
  tenantBySlug(slug: string): TenantRow | undefined;
}

interface LeadRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly receivedAt: number;
  readonly notifiedAt: number | null;
  readonly notRequestAt: number | null;
  readonly purgeAfter: number;
}

export interface FakeSiteLeads {
  readonly siteLeads: SiteLeadsTable;
  count(): number;
  /**
   * Test hook for the state the platform moves later (0025's state columns):
   * marks this tenant's rows received at `receivedAt`. Returns rows changed.
   */
  setState(slug: string, receivedAt: Date, state: { notRequest?: boolean; notified?: boolean }): number;
}

export function fakeSiteLeads(ctx: FakeSiteLeadsContext, now: () => Date): FakeSiteLeads {
  // Only what the counts and the purge read is kept; the request's contents
  // are validated and then not held, so nothing in the fake can leak them.
  let rows: LeadRecord[] = [];

  return {
    count: () => rows.length,
    setState(slug, receivedAt, state) {
      const tenant = ctx.tenantBySlug(slug);
      if (!tenant) return 0;
      let changed = 0;
      const at = now().getTime();
      rows = rows.map((r) => {
        if (r.tenantId !== tenant.id || r.receivedAt !== receivedAt.getTime()) return r;
        changed += 1;
        return { ...r, ...(state.notRequest ? { notRequestAt: at } : {}), ...(state.notified ? { notifiedAt: at } : {}) };
      });
      return changed;
    },
    siteLeads: {
      async insert(slug, input) {
        const op = "siteLeads.insert";
        const lead = validSiteLead(op, input);
        const tenant = ctx.tenantOrThrow(op, slug);
        rows.push({
          id: randomUUID(),
          tenantId: tenant.id,
          receivedAt: lead.receivedAt.getTime(),
          notifiedAt: null,
          notRequestAt: null,
          purgeAfter: lead.purgeAfter.getTime(),
        });
      },

      async countForTenant(slug, range) {
        const op = "siteLeads.countForTenant";
        const from = validInstantArg(op, range?.from, "from").getTime();
        const to = validInstantArg(op, range?.to, "to").getTime();
        const tenant = ctx.tenantBySlug(slug);
        if (!tenant) return 0;
        return rows.filter((r) => r.tenantId === tenant.id && r.notRequestAt === null && r.receivedAt >= from && r.receivedAt < to).length;
      },

      async countAllSince(since) {
        const at = validInstantArg("siteLeads.countAllSince", since, "since").getTime();
        return rows.filter((r) => r.receivedAt >= at).length;
      },

      async opsCounts(at) {
        const t = validInstantArg("siteLeads.opsCounts", at, "now").getTime();
        return {
          stored: rows.length,
          unnotified: rows.filter((r) => r.notifiedAt === null).length,
          pastPurge: rows.filter((r) => r.purgeAfter <= t).length,
        };
      },

      async shortenRetention(slug, purgeAfter) {
        const t = validInstantArg("siteLeads.shortenRetention", purgeAfter, "purgeAfter").getTime();
        const tenant = ctx.tenantBySlug(slug);
        if (!tenant) return 0;
        let changed = 0;
        rows = rows.map((r) => {
          if (r.tenantId !== tenant.id || r.purgeAfter <= t) return r;
          changed += 1;
          return { ...r, purgeAfter: t };
        });
        return changed;
      },

      async deleteExpired(at) {
        const t = validInstantArg("siteLeads.deleteExpired", at, "now").getTime();
        const before = rows.length;
        rows = rows.filter((r) => r.purgeAfter > t);
        return before - rows.length;
      },
    },
  };
}

/**
 * `siteLeads` on the fake (migration 0025). Same input rules as the postgres
 * adapter (`./site-leads`), same counts, same error kinds, same tenant keys.
 * `site-leads-contract.ts` runs one set of cases over both. Process-local:
 * the fake never serves the internet, and it writes nothing to disk.
 *
 * It holds a request's contents because two tenant-keyed reads return them:
 * `getForDelivery`, for composing the owner's email, and `listForTenant`, the
 * owner's own list (INV-27). Every other method returns ids, times or counts.
 */

import { randomUUID } from "node:crypto";
import {
  isRequester,
  LEAD_ID,
  validDelivered,
  validInstantArg,
  validNotRequest,
  validRequesterMatch,
  validSiteLead,
  validUndeliveredOpts,
} from "./site-leads";
import { SITE_LEAD_MAX_NOTIFY_ATTEMPTS, type SiteLeadInsert, type SiteLeadsTable, type TenantRow } from "./types";

export interface FakeSiteLeadsContext {
  tenantOrThrow(op: string, slug: string): TenantRow;
  tenantBySlug(slug: string): TenantRow | undefined;
}

interface LeadRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly receivedAt: number;
  readonly name: string;
  readonly phone: string;
  readonly email: string | null;
  readonly message: string | null;
  readonly extra: Readonly<Record<string, string>>;
  readonly notifiedAt: number | null;
  readonly notifyAttempts: number;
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
  let rows: LeadRecord[] = [];

  function insertRow(op: string, slug: string, input: SiteLeadInsert): string {
    const lead = validSiteLead(op, input);
    const tenant = ctx.tenantOrThrow(op, slug);
    const id = randomUUID();
    rows.push({
      id,
      tenantId: tenant.id,
      receivedAt: lead.receivedAt.getTime(),
      name: lead.name,
      phone: lead.phone,
      email: lead.email,
      message: lead.message,
      extra: { ...lead.extra },
      notifiedAt: null,
      notifyAttempts: 0,
      notRequestAt: null,
      purgeAfter: lead.purgeAfter.getTime(),
    });
    return id;
  }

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
        insertRow("siteLeads.insert", slug, input);
      },

      async insertReturningId(slug, input) {
        return insertRow("siteLeads.insertReturningId", slug, input);
      },

      async getForDelivery(slug, id) {
        if (typeof id !== "string" || !LEAD_ID.test(id)) return null;
        const tenant = ctx.tenantBySlug(slug);
        if (!tenant) return null;
        const r = rows.find((x) => x.tenantId === tenant.id && x.id === id);
        if (!r) return null;
        return {
          id: r.id,
          receivedAt: new Date(r.receivedAt).toISOString(),
          name: r.name,
          phone: r.phone,
          email: r.email,
          message: r.message,
          extra: { ...r.extra },
          notRequest: r.notRequestAt !== null,
          notifiedAt: r.notifiedAt === null ? null : new Date(r.notifiedAt).toISOString(),
          notifyAttempts: r.notifyAttempts,
        };
      },

      async listUndelivered(slug, opts) {
        const { maxAttempts, receivedBefore } = validUndeliveredOpts("siteLeads.listUndelivered", opts);
        const tenant = ctx.tenantBySlug(slug);
        if (!tenant) return [];
        return rows
          .filter((r) => r.tenantId === tenant.id && r.notifiedAt === null && r.notifyAttempts < maxAttempts && r.receivedAt < receivedBefore.getTime())
          .sort((a, b) => a.receivedAt - b.receivedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
          .map((r) => r.id);
      },

      async recordAttempt(slug, id, deliveredInput, atInput) {
        const op = "siteLeads.recordAttempt";
        const delivered = validDelivered(op, deliveredInput);
        const at = validInstantArg(op, atInput, "at").getTime();
        if (typeof id !== "string" || !LEAD_ID.test(id)) return false;
        const tenant = ctx.tenantBySlug(slug);
        if (!tenant) return false;
        let hit = false;
        rows = rows.map((r) => {
          if (r.tenantId !== tenant.id || r.id !== id || r.notifiedAt !== null) return r;
          hit = true;
          return { ...r, notifyAttempts: Math.min(SITE_LEAD_MAX_NOTIFY_ATTEMPTS, r.notifyAttempts + 1), notifiedAt: delivered ? at : null };
        });
        return hit;
      },

      async unnotifiedSummary() {
        const pending = rows.filter((r) => r.notifiedAt === null).map((r) => r.receivedAt);
        return { count: pending.length, oldestReceivedAt: pending.length === 0 ? null : new Date(Math.min(...pending)).toISOString() };
      },

      async listForTenant(slug) {
        const tenant = ctx.tenantBySlug(slug);
        if (!tenant) return [];
        return rows
          .filter((r) => r.tenantId === tenant.id)
          .sort((a, b) => b.receivedAt - a.receivedAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
          .map((r) => ({
            id: r.id,
            receivedAt: new Date(r.receivedAt).toISOString(),
            name: r.name,
            phone: r.phone,
            email: r.email,
            message: r.message,
            extra: { ...r.extra },
            notRequest: r.notRequestAt !== null,
          }));
      },

      async deleteForTenant(slug, id) {
        if (typeof id !== "string" || !LEAD_ID.test(id)) return false;
        const tenant = ctx.tenantBySlug(slug);
        if (!tenant) return false;
        const before = rows.length;
        rows = rows.filter((r) => !(r.tenantId === tenant.id && r.id === id));
        return rows.length < before;
      },

      async setNotRequest(slug, id, notRequestInput) {
        const notRequest = validNotRequest("siteLeads.setNotRequest", notRequestInput);
        if (typeof id !== "string" || !LEAD_ID.test(id)) return false;
        const tenant = ctx.tenantBySlug(slug);
        if (!tenant) return false;
        let hit = false;
        const at = now().getTime();
        rows = rows.map((r) => {
          if (r.tenantId !== tenant.id || r.id !== id) return r;
          hit = true;
          return { ...r, notRequestAt: notRequest ? at : null };
        });
        return hit;
      },

      async deleteForRequester(slug, matchInput) {
        const match = validRequesterMatch("siteLeads.deleteForRequester", matchInput);
        const tenant = ctx.tenantBySlug(slug);
        if (!tenant) return 0;
        const before = rows.length;
        rows = rows.filter((r) => !(r.tenantId === tenant.id && isRequester(r, match)));
        return before - rows.length;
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

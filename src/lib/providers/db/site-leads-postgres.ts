/**
 * `siteLeads` on the live adapter (migration 0025, ADR-0028 decision 4).
 * Built by `postgresDb` with its own helpers, so the same logging (op and time
 * only, never a value), error mapping and retry apply.
 *
 * Counts, never rows. Every read here is a `count: "exact"` HEAD request or a
 * mutation that returns a count, so no request's contents ever come back
 * through this module: the cross-tenant methods are counts only by
 * construction (LF7), and so are the tenant-keyed ones.
 *
 * Repeat safe. `insert` mints the id and posts with `ignore-duplicates` on the
 * primary key, so the fetch layer's retry of a request whose first attempt
 * landed stores nothing twice. `ON CONFLICT DO NOTHING` needs only INSERT,
 * which 0025 grants. `shortenRetention` and `deleteExpired` are idempotent by
 * their filters.
 *
 * Tenant isolation (ADR-0017): the tenant-keyed methods resolve the slug to
 * the tenant id first and filter on it; an unknown slug counts and changes
 * nothing. `purge_after` only ever moves earlier: the update filters on
 * `purge_after > target`, and 0025's trigger refuses a later date anyway.
 *
 * Needs 0025 applied. Every method names `site_leads`; see
 * `site-leads-db.pg.test.ts`, which proves them on scratch Postgres.
 */

import { randomUUID } from "node:crypto";
import { DbError } from "./errors";
import type { PgHelpers } from "./photos-postgres";
import { SITE_LEADS, validInstantArg, validSiteLead } from "./site-leads";
import type { SiteLeadsTable } from "./types";

type CountResult = { count?: number | null };

export function postgresSiteLeads(h: PgHelpers): SiteLeadsTable {
  const { client, run, exec, tenantIdFor } = h;

  /** The tenant id for a slug, or null when there is no such tenant. */
  async function tenantIdOrNull(op: string, slug: string): Promise<string | null> {
    try {
      return await tenantIdFor(op, slug);
    } catch (error) {
      if (error instanceof DbError && error.kind === "not_found") return null;
      throw error;
    }
  }

  /** A count from the response, or a failure: a missing count is never zero (zero would hide stored requests). */
  function countOf(op: string, result: CountResult): number {
    if (typeof result.count !== "number" || !Number.isInteger(result.count) || result.count < 0) {
      throw new DbError("malformed_response", op, {}, "No count in the response.");
    }
    return result.count;
  }

  const headCount = () => client.from(SITE_LEADS).select("id", { count: "exact", head: true });

  return {
    insert: (slug, input) =>
      run("siteLeads.insert", async () => {
        const op = "siteLeads.insert";
        const lead = validSiteLead(op, input);
        const tenantId = await tenantIdFor(op, slug);
        await exec(
          op,
          client.from(SITE_LEADS).upsert(
            {
              id: randomUUID(),
              tenant_id: tenantId,
              received_at: lead.receivedAt.toISOString(),
              name: lead.name,
              phone: lead.phone,
              email: lead.email,
              message: lead.message,
              extra: lead.extra,
              pack: lead.pack,
              form_version: lead.formVersion,
              purge_after: lead.purgeAfter.toISOString(),
            },
            { onConflict: "id", ignoreDuplicates: true },
          ),
        );
      }),

    countForTenant: (slug, range) =>
      run("siteLeads.countForTenant", async () => {
        const op = "siteLeads.countForTenant";
        const from = validInstantArg(op, range?.from, "from");
        const to = validInstantArg(op, range?.to, "to");
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return 0;
        const result = await exec(
          op,
          headCount()
            .eq("tenant_id", tenantId)
            .is("not_request_at", null)
            .gte("received_at", from.toISOString())
            .lt("received_at", to.toISOString()),
        );
        return countOf(op, result);
      }),

    countAllSince: (since) =>
      run("siteLeads.countAllSince", async () => {
        const op = "siteLeads.countAllSince";
        const at = validInstantArg(op, since, "since");
        return countOf(op, await exec(op, headCount().gte("received_at", at.toISOString())));
      }),

    opsCounts: (now) =>
      run("siteLeads.opsCounts", async () => {
        const op = "siteLeads.opsCounts";
        const at = validInstantArg(op, now, "now");
        const stored = countOf(op, await exec(op, headCount()));
        const unnotified = countOf(op, await exec(op, headCount().is("notified_at", null)));
        const pastPurge = countOf(op, await exec(op, headCount().lte("purge_after", at.toISOString())));
        return { stored, unnotified, pastPurge };
      }),

    shortenRetention: (slug, purgeAfter) =>
      run("siteLeads.shortenRetention", async () => {
        const op = "siteLeads.shortenRetention";
        const target = validInstantArg(op, purgeAfter, "purgeAfter").toISOString();
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return 0;
        const result = await exec(
          op,
          client.from(SITE_LEADS).update({ purge_after: target }, { count: "exact" }).eq("tenant_id", tenantId).gt("purge_after", target),
        );
        return countOf(op, result);
      }),

    deleteExpired: (now) =>
      run("siteLeads.deleteExpired", async () => {
        const op = "siteLeads.deleteExpired";
        const at = validInstantArg(op, now, "now").toISOString();
        return countOf(op, await exec(op, client.from(SITE_LEADS).delete({ count: "exact" }).lte("purge_after", at)));
      }),
  };
}

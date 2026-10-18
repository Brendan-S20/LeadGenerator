import { z } from "zod";
import { DbError } from "./errors";
import type { PgHelpers } from "./photos-postgres";
import { TENANT_DOMAIN_EVENTS_TABLE, TENANT_DOMAINS_TABLE, validAction, validDomain, validRecords, validSsl, validStatus } from "./tenant-domains";
import type { TenantDomainRow, TenantDomainsTable } from "./types";

const Timestamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");
const iso = (s: string) => new Date(s).toISOString();
const isoOrNull = (s: string | null) => (s === null ? null : iso(s));

// ssl_status is 0033's column: this adapter needs 0027 and 0033 applied together.
export const TENANT_DOMAIN_COLS = "domain, status, records, last_checked_at, verified_at, created_at, ssl_status, tenants!inner(slug)";
const COLS = TENANT_DOMAIN_COLS;
const Raw = z.object({
  domain: z.string(),
  status: z.enum(["pending", "verifying", "misconfigured", "verified"]),
  records: z.array(z.object({ type: z.enum(["A", "CNAME", "TXT"]), name: z.string(), value: z.string() })),
  last_checked_at: Timestamp.nullable(),
  verified_at: Timestamp.nullable(),
  created_at: Timestamp,
  ssl_status: z.enum(["pending", "issued", "failed"]).nullable(),
  tenants: z.object({ slug: z.string() }),
});
const IdRow = z.object({ domain: z.string() });

function toRow(raw: z.infer<typeof Raw>): TenantDomainRow {
  return {
    slug: raw.tenants.slug,
    domain: raw.domain,
    status: raw.status,
    records: raw.records,
    lastCheckedAt: isoOrNull(raw.last_checked_at),
    verifiedAt: isoOrNull(raw.verified_at),
    createdAt: iso(raw.created_at),
    ssl: raw.ssl_status,
  };
}

export function postgresTenantDomains(h: PgHelpers): TenantDomainsTable {
  const { client, run, exec, rows, one, pageAll, tenantIdFor } = h;

  async function tenantIdOrNull(op: string, slug: string): Promise<string | null> {
    try {
      return await tenantIdFor(op, slug);
    } catch (error) {
      if (error instanceof DbError && error.kind === "not_found") return null;
      throw error;
    }
  }

  return {
    getForTenant: (slug) =>
      run("tenantDomains.getForTenant", async () => {
        const op = "tenantDomains.getForTenant";
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return null;
        const raw = await one(op, Raw, client.from(TENANT_DOMAINS_TABLE).select(COLS).eq("tenant_id", tenantId).maybeSingle());
        return raw ? toRow(raw) : null;
      }),

    insert: (slug, domain, at) =>
      run("tenantDomains.insert", async () => {
        const op = "tenantDomains.insert";
        const d = validDomain(op, domain);
        const tenantId = await tenantIdFor(op, slug);
        // A plain insert: a unique violation on tenant_id or domain surfaces
        // as DbError "conflict", which the caller reports as "unavailable".
        const inserted = await rows(
          op,
          Raw,
          client.from(TENANT_DOMAINS_TABLE).insert({ tenant_id: tenantId, domain: d, created_at: at.toISOString() }).select(COLS),
        );
        const row = inserted[0];
        if (!row) throw new DbError("malformed_response", op, {}, "Insert returned no row.");
        return toRow(row);
      }),

    updateState: (slug, domain, patch) =>
      run("tenantDomains.updateState", async () => {
        const op = "tenantDomains.updateState";
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return false;
        const status = validStatus(op, patch.status);
        const update: Record<string, unknown> = {
          status,
          records: validRecords(op, patch.records),
          last_checked_at: patch.at.toISOString(),
        };
        if (status === "verified") update.verified_at = patch.at.toISOString();
        if (patch.ssl !== undefined) update.ssl_status = validSsl(op, patch.ssl);
        const changed = await rows(
          op,
          IdRow,
          client.from(TENANT_DOMAINS_TABLE).update(update).eq("tenant_id", tenantId).eq("domain", domain).select("domain"),
        );
        return changed.length > 0;
      }),

    remove: (slug, domain) =>
      run("tenantDomains.remove", async () => {
        const op = "tenantDomains.remove";
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return false;
        const gone = await rows(op, IdRow, client.from(TENANT_DOMAINS_TABLE).delete().eq("tenant_id", tenantId).eq("domain", domain).select("domain"));
        return gone.length > 0;
      }),

    logEvent: (slug, event) =>
      run("tenantDomains.logEvent", async () => {
        const op = "tenantDomains.logEvent";
        const tenantId = await tenantIdFor(op, slug);
        await exec(
          op,
          client.from(TENANT_DOMAIN_EVENTS_TABLE).insert({
            tenant_id: tenantId,
            domain: event.domain,
            action: validAction(op, event.action),
            actor: event.actor.slice(0, 128),
            result: event.result.slice(0, 64),
            at: event.at.toISOString(),
          }),
        );
      }),

    countEventsSince: (slug, action, since) =>
      run("tenantDomains.countEventsSince", async () => {
        const op = "tenantDomains.countEventsSince";
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return 0;
        const result = (await exec(
          op,
          client
            .from(TENANT_DOMAIN_EVENTS_TABLE)
            .select("id", { count: "exact", head: true })
            .eq("tenant_id", tenantId)
            .eq("action", validAction(op, action))
            .gte("at", since.toISOString()),
        )) as { count?: number | null };
        if (typeof result.count !== "number") throw new DbError("malformed_response", op, {}, "No count in the response.");
        return result.count;
      }),

    listForOps: () =>
      run("tenantDomains.listForOps", async () => {
        const op = "tenantDomains.listForOps";
        const raws = await pageAll(op, Raw, (from, to) =>
          client.from(TENANT_DOMAINS_TABLE).select(COLS).order("domain", { ascending: true }).range(from, to),
        );
        return raws.map(toRow);
      }),
  };
}

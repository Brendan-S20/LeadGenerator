import { randomUUID } from "node:crypto";
import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import type { PackId } from "@/lib/industry/packs";

/**
 * Where a quote request is kept: `site_leads` (migration 0025, ADR-0028
 * decision 4). The interface the endpoint, the counts and the purge code
 * against, and that `Db.siteLeads` implements.
 *
 *   JOIN POINT (OPEN, sprint ll2): `Db.siteLeads` is integrations-engineer
 *   territory (ADR-0028 build list). It implements `LeadStore` over 0025,
 *   service role, every method tenant-keyed by slug except the counts-only
 *   `countAllSince` and `opsCounts`. Until it lands, `leadStore()` is null in
 *   postgres mode, which makes every form inert (`eligibility.ts`, reason
 *   `no_store`) and the purge a clean no-op (nothing can have been stored).
 *   `inMemoryLeadStore` below is the reference behavior it must match, and
 *   `store.test.ts` its spec.
 *
 * Files mode has no lead store at all: files mode never serves the internet
 * (ADR-0017), and a visitor's details are not written to disk in development.
 *
 * Reading this module is fenced (LF7, `fence.test.ts`).
 */

export const SITE_LEADS_TABLE = "site_leads";
export const LEAD_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;

export interface LeadInsert {
  readonly pack: PackId;
  /** sha256 hex of the labels and consent line the visitor saw. */
  readonly formVersion: string;
  readonly name: string;
  readonly phone: string;
  readonly email: string | null;
  readonly message: string | null;
  readonly extra: Readonly<Record<string, string>>;
  readonly receivedAt: Date;
}

export interface LeadStore {
  /** Stores one request for the tenant at `slug`. purge_after is received_at plus 180 days. */
  insert(slug: string, lead: LeadInsert): Promise<void>;
  /** The owner's count: this tenant's rows received in [from, to), minus those marked not a request. */
  countForTenant(slug: string, range: { from: Date; to: Date }): Promise<number>;
  /** Across tenants, COUNT ONLY: rows received at or after `since` (the deployment cap). */
  countAllSince(since: Date): Promise<number>;
  /** Across tenants, COUNTS ONLY, for /ops and the purge check. */
  opsCounts(now: Date): Promise<{ stored: number; unnotified: number; pastPurge: number }>;
  /** Moves this tenant's purge_after to `purgeAfter` where that is earlier; never later. Returns rows changed. */
  shortenRetention(slug: string, purgeAfter: Date): Promise<number>;
  /** Deletes every row whose purge_after is at or before `now`. Returns rows deleted. */
  deleteExpired(now: Date): Promise<number>;
}

/** A row as the reference keeps it. */
export interface StoredLead {
  readonly id: string;
  readonly slug: string;
  readonly pack: PackId;
  readonly formVersion: string;
  readonly name: string;
  readonly phone: string;
  readonly email: string | null;
  readonly message: string | null;
  readonly extra: Readonly<Record<string, string>>;
  readonly receivedAt: string;
  readonly notifiedAt: string | null;
  readonly notRequestAt: string | null;
  readonly purgeAfter: string;
}

/** The reference behavior, and the test backing. Process-local; never internet-facing. */
export function inMemoryLeadStore(): LeadStore & { rows(): readonly StoredLead[]; markNotRequest(id: string): void } {
  let rows: StoredLead[] = [];
  return {
    async insert(slug, lead) {
      rows.push({
        id: randomUUID(),
        slug,
        pack: lead.pack,
        formVersion: lead.formVersion,
        name: lead.name,
        phone: lead.phone,
        email: lead.email,
        message: lead.message,
        extra: { ...lead.extra },
        receivedAt: lead.receivedAt.toISOString(),
        notifiedAt: null,
        notRequestAt: null,
        purgeAfter: new Date(lead.receivedAt.getTime() + LEAD_RETENTION_MS).toISOString(),
      });
    },
    async countForTenant(slug, { from, to }) {
      return rows.filter((r) => {
        const t = Date.parse(r.receivedAt);
        return r.slug === slug && r.notRequestAt === null && t >= from.getTime() && t < to.getTime();
      }).length;
    },
    async countAllSince(since) {
      return rows.filter((r) => Date.parse(r.receivedAt) >= since.getTime()).length;
    },
    async opsCounts(now) {
      return {
        stored: rows.length,
        unnotified: rows.filter((r) => r.notifiedAt === null).length,
        pastPurge: rows.filter((r) => Date.parse(r.purgeAfter) <= now.getTime()).length,
      };
    },
    async shortenRetention(slug, purgeAfter) {
      let changed = 0;
      rows = rows.map((r) => {
        if (r.slug !== slug || Date.parse(r.purgeAfter) <= purgeAfter.getTime()) return r;
        changed += 1;
        return { ...r, purgeAfter: purgeAfter.toISOString() };
      });
      return changed;
    },
    async deleteExpired(now) {
      const before = rows.length;
      rows = rows.filter((r) => Date.parse(r.purgeAfter) > now.getTime());
      return before - rows.length;
    },
    rows: () => rows,
    markNotRequest(id) {
      rows = rows.map((r) => (r.id === id ? { ...r, notRequestAt: new Date().toISOString() } : r));
    },
  };
}

const METHODS = ["insert", "countForTenant", "countAllSince", "opsCounts", "shortenRetention", "deleteExpired"] as const;

function isLeadStore(value: unknown): value is LeadStore {
  if (value === null || typeof value !== "object") return false;
  const probe = value as Record<string, unknown>;
  return METHODS.every((m) => typeof probe[m] === "function");
}

let installed: LeadStore | null = null;

/** Test hook and composition root: install a store, or null to return to the default. */
export function installLeadStore(store: LeadStore | null): void {
  installed = store;
}

/**
 * The store, or null: an installed one; else `Db.siteLeads` in postgres mode
 * once the provider carries it; else null. Never throws.
 */
export function leadStore(): LeadStore | null {
  if (installed) return installed;
  try {
    if (selectDataBackend() !== "postgres") return null;
    const candidate = (storeDb() as unknown as { siteLeads?: unknown }).siteLeads;
    return isLeadStore(candidate) ? candidate : null;
  } catch {
    return null;
  }
}

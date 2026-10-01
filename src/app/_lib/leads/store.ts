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

/** One request as its own owner sees it (INV-27): everything the visitor gave, and the owner's mark. */
export interface OwnerLead {
  readonly id: string;
  readonly receivedAt: string;
  readonly name: string;
  readonly phone: string;
  readonly email: string | null;
  readonly message: string | null;
  readonly extra: Readonly<Record<string, string>>;
  readonly notRequest: boolean;
}

/**
 * The owner's and the operator's tenant-keyed methods (compliance ll2
 * condition 5, INV-27; ll3b P9, P12 and P14 rest on them). Separate from
 * `LeadStore`, so a store without them is still a valid `LeadStore` and the
 * owner's list is cleanly unavailable rather than half there.
 *
 *   JOIN POINT (OPEN, sprint ll4): `Db.siteLeads` gains these four,
 *   tenant-keyed, over 0025's select, delete and not_request_at grants
 *   (integrations-engineer). `inMemoryLeadStore` is the reference and
 *   `owner.test.ts` the spec. `deleteForRequester` matches a phone by its
 *   digits and an email case-folded, within the one tenant.
 */
export interface LeadOwnerStore {
  /** This tenant's requests, newest first. */
  listForTenant(slug: string): Promise<OwnerLead[]>;
  /** Deletes one of this tenant's requests. False when the id is not this tenant's. */
  deleteForTenant(slug: string, id: string): Promise<boolean>;
  /** Marks one of this tenant's requests not a request, or clears the mark. False when the id is not this tenant's. */
  setNotRequest(slug: string, id: string, notRequest: boolean): Promise<boolean>;
  /** Deletes every request on this tenant from the requester matched by phone digits or email. Returns how many. */
  deleteForRequester(slug: string, match: { phone?: string; email?: string }): Promise<number>;
}

const OWNER_METHODS = ["listForTenant", "deleteForTenant", "setNotRequest", "deleteForRequester"] as const;

/** True when a store carries the owner's methods. */
export function hasOwnerMethods(store: LeadStore): store is LeadStore & LeadOwnerStore {
  const probe = store as unknown as Record<string, unknown>;
  return OWNER_METHODS.every((m) => typeof probe[m] === "function");
}

/** One request with its delivery state, for composing `lead_received`. */
export interface DeliveryLead extends OwnerLead {
  readonly notifiedAt: string | null;
  readonly notifyAttempts: number;
}

/**
 * Delivery (LF3; compliance ll4 switch-on item 1). Tenant-keyed, but for the
 * one counts-only summary /ops reads.
 *
 *   JOIN POINT (OPEN, sprint ll5): `Db.siteLeads` gains these five over
 *   0025's notified_at and notify_attempts grants (integrations-engineer).
 *   `inMemoryLeadStore` is the reference and `delivery.test.ts` the spec.
 *   Until they land, a form cannot go live (`eligibility.ts`: no delivery is
 *   no live form), so no request is ever stored that could not be sent.
 */
export interface LeadDeliveryStore {
  /** Stores one request, as `insert`, and returns its id. */
  insertReturningId(slug: string, lead: LeadInsert): Promise<string>;
  /** One of this tenant's requests with its delivery state, or null when the id is not this tenant's. */
  getForDelivery(slug: string, id: string): Promise<DeliveryLead | null>;
  /** This tenant's undelivered ids with fewer than `maxAttempts` attempts, received before `receivedBefore`, oldest first. */
  listUndelivered(slug: string, opts: { maxAttempts: number; receivedBefore: Date }): Promise<string[]>;
  /** One attempt: notify_attempts plus one, and notified_at = `at` when delivered. False when the row is gone or already notified. */
  recordAttempt(slug: string, id: string, delivered: boolean, at: Date): Promise<boolean>;
  /** Across tenants, COUNT AND AGE ONLY: undelivered rows and the oldest one's receipt time. */
  unnotifiedSummary(): Promise<{ count: number; oldestReceivedAt: string | null }>;
}

const DELIVERY_METHODS = ["insertReturningId", "getForDelivery", "listUndelivered", "recordAttempt", "unnotifiedSummary"] as const;

/** True when a store carries the delivery methods. */
export function hasDeliveryMethods(store: LeadStore): store is LeadStore & LeadDeliveryStore {
  const probe = store as unknown as Record<string, unknown>;
  return DELIVERY_METHODS.every((m) => typeof probe[m] === "function");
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
  readonly notifyAttempts: number;
  readonly purgeAfter: string;
}

/** The reference behavior, and the test backing. Process-local; never internet-facing. */
export function inMemoryLeadStore(): LeadStore & LeadOwnerStore & LeadDeliveryStore & { rows(): readonly StoredLead[]; markNotRequest(id: string): void } {
  let rows: StoredLead[] = [];
  const digits = (s: string) => s.replace(/\D/g, "");
  const insertRow = (slug: string, lead: LeadInsert): string => {
    const id = randomUUID();
    rows.push({
      id,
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
      notifyAttempts: 0,
      purgeAfter: new Date(lead.receivedAt.getTime() + LEAD_RETENTION_MS).toISOString(),
    });
    return id;
  };
  return {
    async insertReturningId(slug, lead) {
      return insertRow(slug, lead);
    },
    async getForDelivery(slug, id) {
      const r = rows.find((x) => x.slug === slug && x.id === id);
      if (!r) return null;
      return {
        id: r.id,
        receivedAt: r.receivedAt,
        name: r.name,
        phone: r.phone,
        email: r.email,
        message: r.message,
        extra: { ...r.extra },
        notRequest: r.notRequestAt !== null,
        notifiedAt: r.notifiedAt,
        notifyAttempts: r.notifyAttempts,
      };
    },
    async listUndelivered(slug, { maxAttempts, receivedBefore }) {
      return rows
        .filter((r) => r.slug === slug && r.notifiedAt === null && r.notifyAttempts < maxAttempts && Date.parse(r.receivedAt) < receivedBefore.getTime())
        .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt))
        .map((r) => r.id);
    },
    async recordAttempt(slug, id, delivered, at) {
      let hit = false;
      rows = rows.map((r) => {
        if (r.slug !== slug || r.id !== id || r.notifiedAt !== null) return r;
        hit = true;
        return { ...r, notifyAttempts: Math.min(10, r.notifyAttempts + 1), notifiedAt: delivered ? at.toISOString() : null };
      });
      return hit;
    },
    async unnotifiedSummary() {
      const pending = rows.filter((r) => r.notifiedAt === null).map((r) => r.receivedAt).sort();
      return { count: pending.length, oldestReceivedAt: pending[0] ?? null };
    },
    async listForTenant(slug) {
      return rows
        .filter((r) => r.slug === slug)
        .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
        .map((r) => ({
          id: r.id,
          receivedAt: r.receivedAt,
          name: r.name,
          phone: r.phone,
          email: r.email,
          message: r.message,
          extra: { ...r.extra },
          notRequest: r.notRequestAt !== null,
        }));
    },
    async deleteForTenant(slug, id) {
      const before = rows.length;
      rows = rows.filter((r) => !(r.slug === slug && r.id === id));
      return rows.length < before;
    },
    async setNotRequest(slug, id, notRequest) {
      let hit = false;
      rows = rows.map((r) => {
        if (r.slug !== slug || r.id !== id) return r;
        hit = true;
        return { ...r, notRequestAt: notRequest ? new Date().toISOString() : null };
      });
      return hit;
    },
    async deleteForRequester(slug, match) {
      const phone = match.phone ? digits(match.phone) : null;
      const email = match.email ? match.email.trim().toLowerCase() : null;
      const before = rows.length;
      rows = rows.filter(
        (r) => !(r.slug === slug && ((phone !== null && digits(r.phone) === phone) || (email !== null && r.email !== null && r.email.trim().toLowerCase() === email))),
      );
      return before - rows.length;
    },
    async insert(slug, lead) {
      insertRow(slug, lead);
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

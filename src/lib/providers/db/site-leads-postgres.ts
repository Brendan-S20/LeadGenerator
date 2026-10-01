/**
 * `siteLeads` on the live adapter (migration 0025, ADR-0028 decision 4).
 * Built by `postgresDb` with its own helpers, so the same logging (op and time
 * only, never a value), error mapping and retry apply.
 *
 * Counts, ids and one read of contents. Every read here but one is a
 * `count: "exact"` HEAD request, an id list, or a mutation that returns a
 * count. The exception is `getForDelivery`: one row of one tenant, by id, for
 * composing the owner's email (LF3), and `listForTenant`, the owner's own
 * list (INV-27). The cross-tenant methods are counts (and one age) only by
 * construction (LF7). The delivery writes use 0025's notified_at and
 * notify_attempts grants, the owner's mark its not_request_at grant, and the
 * owner's and requester's deletions its delete grant, each tenant-keyed.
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
import { z } from "zod";
import { DbError } from "./errors";
import type { PgHelpers } from "./photos-postgres";
import {
  isRequester,
  LEAD_ID,
  SITE_LEADS,
  validDelivered,
  validInstantArg,
  validNotRequest,
  validRequesterMatch,
  validSiteLead,
  validUndeliveredOpts,
  type ValidSiteLead,
} from "./site-leads";
import { SITE_LEAD_MAX_NOTIFY_ATTEMPTS, type SiteLeadForDelivery, type SiteLeadOwnerRow, type SiteLeadsTable } from "./types";

const Timestamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");
const iso = (s: string) => new Date(s).toISOString();
const IdRow = z.object({ id: z.string() });

/** getForDelivery's one row: the request and its delivery state. */
const DELIVERY_COLS = "id, received_at, name, phone, email, message, extra, not_request_at, notified_at, notify_attempts";
const DeliveryRaw = z.object({
  id: z.string(),
  received_at: Timestamp,
  name: z.string(),
  phone: z.string(),
  email: z.string().nullable(),
  message: z.string().nullable(),
  extra: z.record(z.string()),
  not_request_at: Timestamp.nullable(),
  notified_at: Timestamp.nullable(),
  notify_attempts: z.number().int().min(0).max(SITE_LEAD_MAX_NOTIFY_ATTEMPTS),
});

/** listForTenant's rows: the request as the owner sees it. */
const OWNER_COLS = "id, received_at, name, phone, email, message, extra, not_request_at";
const OwnerRaw = DeliveryRaw.omit({ notified_at: true, notify_attempts: true });

function toOwnerRow(raw: z.infer<typeof OwnerRaw>): SiteLeadOwnerRow {
  return {
    id: raw.id,
    receivedAt: iso(raw.received_at),
    name: raw.name,
    phone: raw.phone,
    email: raw.email,
    message: raw.message,
    extra: { ...raw.extra },
    notRequest: raw.not_request_at !== null,
  };
}

/** deleteForRequester's read: only what the match compares. */
const MatchRaw = z.object({ id: z.string(), phone: z.string(), email: z.string().nullable() });

/** recordAttempt's read of the state it moves. */
const AttemptRaw = z.object({ notified_at: Timestamp.nullable(), notify_attempts: z.number().int().min(0).max(SITE_LEAD_MAX_NOTIFY_ATTEMPTS) });
const OldestRaw = z.object({ received_at: Timestamp });

type CountResult = { count?: number | null };

export function postgresSiteLeads(h: PgHelpers, now: () => Date = () => new Date()): SiteLeadsTable {
  const { client, run, exec, rows, one, pageAll, tenantIdFor } = h;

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

  /** One insert with an id minted here, ignore-duplicates on it: a replayed request stores nothing twice. */
  async function insertWithId(op: string, tenantId: string, lead: ValidSiteLead): Promise<string> {
    const id = randomUUID();
    await exec(
      op,
      client.from(SITE_LEADS).upsert(
        {
          id,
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
    return id;
  }

  return {
    insertReturningId: (slug, input) =>
      run("siteLeads.insertReturningId", async () => {
        const op = "siteLeads.insertReturningId";
        const lead = validSiteLead(op, input);
        return insertWithId(op, await tenantIdFor(op, slug), lead);
      }),

    getForDelivery: (slug, id) =>
      run("siteLeads.getForDelivery", async () => {
        const op = "siteLeads.getForDelivery";
        if (typeof id !== "string" || !LEAD_ID.test(id)) return null;
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return null;
        const raw = await one(op, DeliveryRaw, client.from(SITE_LEADS).select(DELIVERY_COLS).eq("id", id).eq("tenant_id", tenantId).maybeSingle());
        if (!raw) return null;
        const lead: SiteLeadForDelivery = {
          id: raw.id,
          receivedAt: iso(raw.received_at),
          name: raw.name,
          phone: raw.phone,
          email: raw.email,
          message: raw.message,
          extra: { ...raw.extra },
          notRequest: raw.not_request_at !== null,
          notifiedAt: raw.notified_at === null ? null : iso(raw.notified_at),
          notifyAttempts: raw.notify_attempts,
        };
        return lead;
      }),

    listUndelivered: (slug, opts) =>
      run("siteLeads.listUndelivered", async () => {
        const op = "siteLeads.listUndelivered";
        const { maxAttempts, receivedBefore } = validUndeliveredOpts(op, opts);
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null || maxAttempts === 0) return [];
        const ids = await pageAll(op, IdRow, (from, to) =>
          client
            .from(SITE_LEADS)
            .select("id")
            .eq("tenant_id", tenantId)
            .is("notified_at", null)
            .lt("notify_attempts", maxAttempts)
            .lt("received_at", receivedBefore.toISOString())
            .order("received_at", { ascending: true })
            .order("id", { ascending: true })
            .range(from, to),
        );
        return ids.map((r) => r.id);
      }),

    recordAttempt: (slug, id, deliveredInput, atInput) =>
      run("siteLeads.recordAttempt", async () => {
        const op = "siteLeads.recordAttempt";
        const delivered = validDelivered(op, deliveredInput);
        const at = validInstantArg(op, atInput, "at").toISOString();
        if (typeof id !== "string" || !LEAD_ID.test(id)) return false;
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return false;
        const read = () => one(op, AttemptRaw, client.from(SITE_LEADS).select("notified_at, notify_attempts").eq("id", id).eq("tenant_id", tenantId).maybeSingle());
        // PostgREST cannot write notify_attempts + 1, so this is a compare-and-set
        // on the count it read, over 0025's two update grants only, and only
        // while notified_at is null. A lost race reads again and tries again.
        for (let tries = 0; tries < 3; tries += 1) {
          const current = await read();
          if (!current || current.notified_at !== null) return false;
          const next = Math.min(SITE_LEAD_MAX_NOTIFY_ATTEMPTS, current.notify_attempts + 1);
          const updated = await rows(
            op,
            IdRow,
            client
              .from(SITE_LEADS)
              .update({ notify_attempts: next, ...(delivered ? { notified_at: at } : {}) })
              .eq("id", id)
              .eq("tenant_id", tenantId)
              .is("notified_at", null)
              .eq("notify_attempts", current.notify_attempts)
              .select("id"),
          );
          if (updated.length === 1) return true;
          // Nothing matched. If the row now shows exactly this attempt (the
          // fetch layer replayed an update whose first answer was lost), it is
          // ours; otherwise someone else moved it, so read again.
          const after = await read();
          if (!after) return false;
          if (after.notify_attempts === next && (delivered ? after.notified_at !== null && iso(after.notified_at) === at : after.notified_at === null)) return true;
          if (after.notified_at !== null) return false;
        }
        throw new DbError("conflict", op, {}, "The attempt count kept moving; nothing was recorded.");
      }),

    unnotifiedSummary: () =>
      run("siteLeads.unnotifiedSummary", async () => {
        const op = "siteLeads.unnotifiedSummary";
        const count = countOf(op, await exec(op, headCount().is("notified_at", null)));
        if (count === 0) return { count, oldestReceivedAt: null };
        const oldest = await rows(op, OldestRaw, client.from(SITE_LEADS).select("received_at").is("notified_at", null).order("received_at", { ascending: true }).limit(1));
        return { count, oldestReceivedAt: oldest[0] ? iso(oldest[0].received_at) : null };
      }),

    listForTenant: (slug) =>
      run("siteLeads.listForTenant", async () => {
        const op = "siteLeads.listForTenant";
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return [];
        const raws = await pageAll(op, OwnerRaw, (from, to) =>
          client
            .from(SITE_LEADS)
            .select(OWNER_COLS)
            .eq("tenant_id", tenantId)
            .order("received_at", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to),
        );
        return raws.map(toOwnerRow);
      }),

    deleteForTenant: (slug, id) =>
      run("siteLeads.deleteForTenant", async () => {
        const op = "siteLeads.deleteForTenant";
        if (typeof id !== "string" || !LEAD_ID.test(id)) return false;
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return false;
        const deleted = countOf(op, await exec(op, client.from(SITE_LEADS).delete({ count: "exact" }).eq("id", id).eq("tenant_id", tenantId)));
        if (deleted > 1) throw new DbError("malformed_response", op, {}, "The delete matched more than one request.");
        return deleted === 1;
      }),

    setNotRequest: (slug, id, notRequestInput) =>
      run("siteLeads.setNotRequest", async () => {
        const op = "siteLeads.setNotRequest";
        const notRequest = validNotRequest(op, notRequestInput);
        if (typeof id !== "string" || !LEAD_ID.test(id)) return false;
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return false;
        // 0025's not_request_at grant, and nothing else.
        const result = await exec(
          op,
          client
            .from(SITE_LEADS)
            .update({ not_request_at: notRequest ? now().toISOString() : null }, { count: "exact" })
            .eq("id", id)
            .eq("tenant_id", tenantId),
        );
        const changed = countOf(op, result);
        if (changed > 1) throw new DbError("malformed_response", op, {}, "The update matched more than one request.");
        return changed === 1;
      }),

    deleteForRequester: (slug, matchInput) =>
      run("siteLeads.deleteForRequester", async () => {
        const op = "siteLeads.deleteForRequester";
        const match = validRequesterMatch(op, matchInput);
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return 0;
        // PostgREST cannot filter on a phone's digits, so the match runs here,
        // over this tenant's phones and emails only, and never leaves this
        // function: the delete is by id, within the tenant, and returns a count.
        const candidates = await pageAll(op, MatchRaw, (from, to) =>
          client.from(SITE_LEADS).select("id, phone, email").eq("tenant_id", tenantId).order("id", { ascending: true }).range(from, to),
        );
        const ids = candidates.filter((r) => isRequester(r, match)).map((r) => r.id);
        let deleted = 0;
        for (let i = 0; i < ids.length; i += 100) {
          const chunk = ids.slice(i, i + 100);
          deleted += countOf(op, await exec(op, client.from(SITE_LEADS).delete({ count: "exact" }).eq("tenant_id", tenantId).in("id", chunk)));
        }
        return deleted;
      }),

    insert: (slug, input) =>
      run("siteLeads.insert", async () => {
        const op = "siteLeads.insert";
        const lead = validSiteLead(op, input);
        await insertWithId(op, await tenantIdFor(op, slug), lead);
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

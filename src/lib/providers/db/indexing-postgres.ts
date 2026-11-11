import { z } from "zod";
import { DbError } from "./errors";
import type { PgHelpers } from "./photos-postgres";
import { INDEX_APPROVAL_ACTIONS, INDEX_APPROVAL_EVENTS_TABLE, NOT_APPROVED, validIndexEvent, type IndexApprovalAction, type IndexApprovalEventRow, type IndexingTable } from "./indexing";

/**
 * Issue #41: the index approval columns on `tenants` and the 0057 ledger,
 * every method keyed by the tenant's slug. Built by the app store from the
 * adapter's own helpers (`pgHelpersOf`), so it shares the one client, the
 * retry policy and the tenant resolution with every other table.
 */

const Timestamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");
const iso = (s: string) => new Date(s).toISOString();

const STATE_COLS = "index_approved_at, index_approved_by";
const RawState = z.object({ index_approved_at: Timestamp.nullable(), index_approved_by: z.string().nullable() });

const EVENT_COLS = "action, actor, paths, reason, at";
const RawEvent = z.object({
  action: z.enum(INDEX_APPROVAL_ACTIONS as [IndexApprovalAction, ...IndexApprovalAction[]]),
  actor: z.string(),
  paths: z.array(z.string()),
  reason: z.string().nullable(),
  at: Timestamp,
});

export function postgresIndexing(h: PgHelpers): IndexingTable {
  const { client, run, exec, one, rows, tenantIdFor } = h;

  async function tenantIdOrNull(op: string, slug: string): Promise<string | null> {
    try {
      return await tenantIdFor(op, slug);
    } catch (error) {
      if (error instanceof DbError && error.kind === "not_found") return null;
      throw error;
    }
  }

  async function write(op: string, slug: string, patch: Record<string, string | null>, event: Parameters<typeof validIndexEvent>[1]): Promise<void> {
    const e = validIndexEvent(op, event);
    const tenantId = await tenantIdFor(op, slug);
    await exec(op, client.from("tenants").update(patch).eq("id", tenantId));
    await exec(
      op,
      client.from(INDEX_APPROVAL_EVENTS_TABLE).insert({
        tenant_id: tenantId,
        action: e.action,
        actor: e.actor,
        paths: [...e.paths],
        reason: e.reason,
        at: e.at.toISOString(),
      }),
    );
  }

  return {
    state: (slug) =>
      run("indexing.state", async () => {
        const op = "indexing.state";
        const raw = await one(op, RawState, client.from("tenants").select(STATE_COLS).eq("slug", slug).limit(1).maybeSingle());
        if (!raw || raw.index_approved_at === null || raw.index_approved_by === null) return NOT_APPROVED;
        return { approvedAt: iso(raw.index_approved_at), approvedBy: raw.index_approved_by };
      }),

    approve: (slug, event) =>
      run("indexing.approve", () =>
        write(
          "indexing.approve",
          slug,
          { index_approved_at: event.at.toISOString(), index_approved_by: event.actor.trim() },
          { action: "approve", actor: event.actor, paths: event.paths, reason: null, at: event.at },
        ),
      ),

    revoke: (slug, event) =>
      run("indexing.revoke", () =>
        write(
          "indexing.revoke",
          slug,
          { index_approved_at: null, index_approved_by: null },
          { action: "revoke", actor: event.actor, paths: [], reason: event.reason, at: event.at },
        ),
      ),

    events: (slug) =>
      run("indexing.events", async () => {
        const op = "indexing.events";
        const tenantId = await tenantIdOrNull(op, slug);
        if (tenantId === null) return [];
        const raws = await rows(
          op,
          RawEvent,
          client.from(INDEX_APPROVAL_EVENTS_TABLE).select(EVENT_COLS).eq("tenant_id", tenantId).order("at", { ascending: true }).order("id", { ascending: true }),
        );
        return raws.map((r): IndexApprovalEventRow => ({ slug, action: r.action, actor: r.actor, paths: r.paths, reason: r.reason, at: iso(r.at) }));
      }),
  };
}

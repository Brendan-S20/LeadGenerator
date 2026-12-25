import { z } from "zod";
import { DbError } from "@/lib/providers/db/errors";
import type { PgHelpers } from "@/lib/providers/db/photos-postgres";
import type { DriftItem, DriftItemStore } from "./drift";

/**
 * The approval-item store over `gbp_drift_items` (migration 0075, issue #64
 * slice 64-B). 0075 is applied in production (checked read-only 2026-12-24); a
 * database without it fails every call here as a missing table.
 *
 * Service role only (0075 enables RLS and grants no client role). Rows hold
 * our confirmed values and the keyed `seen`, which is Google-derived Content
 * and is deleted on time (INV-6, `drift.ts`). The partial unique index
 * `gbp_drift_items_open_location` allows one open row per tenant and location:
 * an `open` that loses that race reads the winner back and returns it, so a
 * concurrent check never creates a second open row.
 */

const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

export const GBP_DRIFT_ITEMS_TABLE = "gbp_drift_items";
const COLS = "id, location_id, plan_id, changes, state, opened_at";

const Timestamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");
const RawItem = z.object({
  id: z.string(),
  location_id: z.string(),
  plan_id: z.string().regex(/^[0-9a-f]{64}$/),
  changes: z.array(z.object({ field: z.string(), after: z.unknown(), seen: z.string().optional(), restores: z.literal(true).optional() })),
  state: z.enum(["open", "approved", "dismissed", "superseded"]),
  opened_at: Timestamp,
});

function toItem(raw: z.infer<typeof RawItem>, tenantSlug: string): DriftItem {
  return {
    id: raw.id,
    tenantSlug,
    locationId: raw.location_id,
    planId: raw.plan_id,
    changes: raw.changes as unknown as DriftItem["changes"],
    state: raw.state,
    openedAt: new Date(new Date(raw.opened_at).toISOString()),
  };
}

export function postgresDriftItemStore(h: PgHelpers): DriftItemStore {
  const { client, run, rows, one, pageAll, tenantIdFor } = h;

  async function openRow(op: string, tenantId: string, tenantSlug: string, locationId: string): Promise<DriftItem | null> {
    const raw = await one(op, RawItem, client.from(GBP_DRIFT_ITEMS_TABLE).select(COLS).eq("tenant_id", tenantId).eq("location_id", locationId).eq("state", "open").maybeSingle());
    return raw ? toItem(raw, tenantSlug) : null;
  }

  async function tenantIdOrNull(op: string, slug: string): Promise<string | null> {
    try {
      return await tenantIdFor(op, slug);
    } catch (error) {
      if (error instanceof DbError && error.kind === "not_found") return null;
      throw error;
    }
  }

  /** Moves one open row of this tenant to a closed state with `decided_at`. A decided row, another tenant's row or a missing one changes nothing. */
  function close(op: string, id: string, tenantSlug: string, state: "approved" | "dismissed" | "superseded", at: Date): Promise<boolean> {
    return run(op, async () => {
      if (!isUuid(id)) return false;
      const tenantId = await tenantIdOrNull(op, tenantSlug);
      if (tenantId === null) return false;
      const raw = await one(
        op,
        z.object({ id: z.string() }),
        client.from(GBP_DRIFT_ITEMS_TABLE).update({ state, decided_at: at.toISOString() }).eq("id", id).eq("tenant_id", tenantId).eq("state", "open").select("id").maybeSingle(),
      );
      return raw !== null;
    });
  }

  return {
    // 0075 has no foreign key to `tenants`, so the slugs are a second read.
    held: () =>
      run("gbp.drift.held", async () => {
        const op = "gbp.drift.held";
        const raws = await pageAll(op, z.object({ tenant_id: z.string(), location_id: z.string() }), (from, to) =>
          client.from(GBP_DRIFT_ITEMS_TABLE).select("tenant_id, location_id").order("id", { ascending: true }).range(from, to),
        );
        const ids = [...new Set(raws.map((r) => r.tenant_id))];
        const slugs = new Map<string, string>();
        for (let i = 0; i < ids.length; i += 100) {
          const found = await rows(op, z.object({ id: z.string(), slug: z.string() }), client.from("tenants").select("id, slug").in("id", ids.slice(i, i + 100)));
          for (const t of found) slugs.set(t.id, t.slug);
        }
        const out = new Map<string, { tenantSlug: string; locationId: string }>();
        for (const r of raws) {
          const tenantSlug = slugs.get(r.tenant_id);
          if (tenantSlug !== undefined) out.set(JSON.stringify([tenantSlug, r.location_id]), { tenantSlug, locationId: r.location_id });
        }
        return [...out.values()];
      }),

    openFor: (tenantSlug, locationId) =>
      run("gbp.drift.openFor", async () => {
        const op = "gbp.drift.openFor";
        const tenantId = await tenantIdOrNull(op, tenantSlug);
        return tenantId === null ? null : openRow(op, tenantId, tenantSlug, locationId);
      }),

    open: (item) =>
      run("gbp.drift.open", async () => {
        const op = "gbp.drift.open";
        const tenantId = await tenantIdFor(op, item.tenantSlug);
        try {
          const raw = await one(
            op,
            RawItem,
            client
              .from(GBP_DRIFT_ITEMS_TABLE)
              .insert({
                tenant_id: tenantId,
                location_id: item.locationId,
                plan_id: item.planId,
                changes: item.changes.map((c) => ({ field: c.field, after: c.after, seen: c.seen, restores: c.restores })),
                state: "open",
                opened_at: item.openedAt.toISOString(),
              })
              .select(COLS)
              .single(),
          );
          if (!raw) throw new DbError("malformed_response", op, {}, "The insert returned no row.");
          return toItem(raw, item.tenantSlug);
        } catch (error) {
          // Another open item holds the location (the 0075 partial unique index): return it, never a second.
          if (!(error instanceof DbError && error.kind === "conflict")) throw error;
          const existing = await openRow(op, tenantId, item.tenantSlug, item.locationId);
          if (!existing) throw error;
          return existing;
        }
      }),

    openItem: (id, tenantSlug) =>
      run("gbp.drift.openItem", async () => {
        const op = "gbp.drift.openItem";
        if (!isUuid(id)) return null;
        const tenantId = await tenantIdOrNull(op, tenantSlug);
        if (tenantId === null) return null;
        const raw = await one(op, RawItem, client.from(GBP_DRIFT_ITEMS_TABLE).select(COLS).eq("id", id).eq("tenant_id", tenantId).eq("state", "open").maybeSingle());
        return raw ? toItem(raw, tenantSlug) : null;
      }),

    latestFor: (tenantSlug, locationId) =>
      run("gbp.drift.latestFor", async () => {
        const op = "gbp.drift.latestFor";
        const tenantId = await tenantIdOrNull(op, tenantSlug);
        if (tenantId === null) return null;
        const raw = await one(op, RawItem, client.from(GBP_DRIFT_ITEMS_TABLE).select(COLS).eq("tenant_id", tenantId).eq("location_id", locationId).order("opened_at", { ascending: false }).limit(1).maybeSingle());
        return raw ? toItem(raw, tenantSlug) : null;
      }),

    history: (tenantSlug, locationId) =>
      run("gbp.drift.history", async () => {
        const op = "gbp.drift.history";
        const tenantId = await tenantIdOrNull(op, tenantSlug);
        if (tenantId === null) return [];
        // The newest 200 are plenty: one item opens at most per daily run.
        const raws = await rows(op, RawItem, client.from(GBP_DRIFT_ITEMS_TABLE).select(COLS).eq("tenant_id", tenantId).eq("location_id", locationId).order("opened_at", { ascending: false }).limit(200));
        return raws.map((r) => toItem(r, tenantSlug));
      }),

    supersede: async (id, tenantSlug, at) => {
      await close("gbp.drift.supersede", id, tenantSlug, "superseded", at);
    },

    decide: (id, tenantSlug, state, at) => close("gbp.drift.decide", id, tenantSlug, state, at),

    reopen: (id, tenantSlug) =>
      run("gbp.drift.reopen", async () => {
        const op = "gbp.drift.reopen";
        if (!isUuid(id)) return;
        const tenantId = await tenantIdOrNull(op, tenantSlug);
        if (tenantId === null) return;
        try {
          await rows(op, z.object({ id: z.string() }), client.from(GBP_DRIFT_ITEMS_TABLE).update({ state: "open", decided_at: null }).eq("id", id).eq("tenant_id", tenantId).eq("state", "approved").select("id"));
        } catch (error) {
          // Another item was opened for this location meanwhile: that one asks.
          if (!(error instanceof DbError && error.kind === "conflict")) throw error;
        }
      }),

    purgeOpenedBefore: (cutoff) =>
      run("gbp.drift.purge", async () => {
        const gone = await rows("gbp.drift.purge", z.object({ id: z.string() }), client.from(GBP_DRIFT_ITEMS_TABLE).delete().lt("opened_at", cutoff.toISOString()).select("id"));
        return gone.length;
      }),

    deleteFor: (tenantSlug, locationId) =>
      run("gbp.drift.deleteFor", async () => {
        const op = "gbp.drift.deleteFor";
        const tenantId = await tenantIdOrNull(op, tenantSlug);
        if (tenantId === null) return 0;
        const all = client.from(GBP_DRIFT_ITEMS_TABLE).delete().eq("tenant_id", tenantId);
        const gone = await rows(op, z.object({ id: z.string() }), (locationId === undefined ? all : all.eq("location_id", locationId)).select("id"));
        return gone.length;
      }),
  };
}

import { z } from "zod";
import type { ConnectedAccountSnapshot } from "@/lib/providers/billing/stripe-connect";
import { createDbClient, type DbClient, type DbClientOptions } from "./client";
import { DbError, fromPostgrest } from "./errors";
import {
  STRIPE_CONNECT_ACCOUNTS_TABLE,
  STRIPE_CONNECT_EVENTS_TABLE,
  type ApplyOutcome,
  type ConnectAccountRow,
  type ConnectStore,
} from "./stripe-connect";

/**
 * `ConnectStore` over migration 0055 (issue #174, ADR-0051). Service role:
 * 0055 leaves no grant to anon or authenticated, so this adapter is the only
 * reader. Not wired while 0055 is unapplied (`src/app/_lib/shop/wiring.ts`).
 *
 * The status update is one conditional UPDATE (live row, not older than what
 * is stored), so two deliveries racing cannot roll a status back. The event
 * id is recorded after the change it carries is applied: a crash between the
 * two leaves the id unrecorded, and Stripe's retry applies the same snapshot
 * again, which changes nothing.
 */

const Timestamp = z.string().refine((s) => !Number.isNaN(new Date(s).getTime()), "timestamp");
const COLS = "account_id, charges_enabled, payouts_enabled, details_submitted, disabled_reason, livemode, connected_at, status_at, disconnected_at, tenants!inner(slug)";
const Raw = z.object({
  account_id: z.string(),
  charges_enabled: z.boolean(),
  payouts_enabled: z.boolean(),
  details_submitted: z.boolean(),
  disabled_reason: z.string().nullable(),
  livemode: z.boolean(),
  connected_at: Timestamp,
  status_at: Timestamp,
  disconnected_at: Timestamp.nullable(),
  tenants: z.union([z.object({ slug: z.string() }), z.array(z.object({ slug: z.string() })).min(1)]),
});
const IdRow = z.object({ id: z.string() });

function toRow(raw: z.infer<typeof Raw>): ConnectAccountRow {
  const tenant = Array.isArray(raw.tenants) ? raw.tenants[0]! : raw.tenants;
  return {
    tenantSlug: tenant.slug,
    accountId: raw.account_id,
    chargesEnabled: raw.charges_enabled,
    payoutsEnabled: raw.payouts_enabled,
    detailsSubmitted: raw.details_submitted,
    disabledReason: raw.disabled_reason,
    livemode: raw.livemode,
    connectedAt: new Date(raw.connected_at),
    statusAt: new Date(raw.status_at),
    disconnectedAt: raw.disconnected_at ? new Date(raw.disconnected_at) : null,
  };
}

const statusColumns = (s: ConnectedAccountSnapshot, at: Date) => ({
  charges_enabled: s.chargesEnabled,
  payouts_enabled: s.payoutsEnabled,
  details_submitted: s.detailsSubmitted,
  disabled_reason: s.disabledReason,
  status_at: at.toISOString(),
});

type Result = { data: unknown; error: { message: string; code?: string } | null; status: number };

export interface PostgresConnectOptions extends DbClientOptions {
  readonly client?: DbClient;
}

export function postgresConnectStore(options: PostgresConnectOptions = {}): ConnectStore {
  const client = options.client ?? createDbClient(options);

  async function exec(op: string, query: PromiseLike<unknown>): Promise<Result> {
    try {
      const result = (await query) as Result;
      if (result.error) throw fromPostgrest(op, result.error as never, result.status);
      return result;
    } catch (error) {
      if (error instanceof DbError) throw error;
      throw new DbError("malformed_response", op, {}, "unexpected adapter failure");
    }
  }

  function parse<S extends z.ZodTypeAny>(op: string, schema: S, value: unknown): z.output<S> {
    const parsed = schema.safeParse(value);
    if (parsed.success) return parsed.data;
    throw new DbError("malformed_response", op, {}, `Unexpected shape at ${parsed.error.issues[0]?.path.join(".") || "(root)"}.`);
  }

  async function tenantId(op: string, slug: string): Promise<string> {
    const { data } = await exec(op, client.from("tenants").select("id").eq("slug", slug).maybeSingle());
    if (data === null || data === undefined) throw new DbError("not_found", op, {}, "No tenant for that slug.");
    return parse(op, IdRow, data).id;
  }

  async function byAccount(op: string, accountId: string): Promise<ConnectAccountRow | null> {
    const { data } = await exec(op, client.from(STRIPE_CONNECT_ACCOUNTS_TABLE).select(COLS).eq("account_id", accountId).maybeSingle());
    return data === null || data === undefined ? null : toRow(parse(op, Raw, data));
  }

  async function seen(op: string, eventId: string): Promise<boolean> {
    const { data } = await exec(op, client.from(STRIPE_CONNECT_EVENTS_TABLE).select("event_id").eq("event_id", eventId).maybeSingle());
    return data !== null && data !== undefined;
  }

  async function record(op: string, eventId: string, accountId: string, type: string): Promise<void> {
    await exec(op, client.from(STRIPE_CONNECT_EVENTS_TABLE).upsert({ event_id: eventId, account_id: accountId, type }, { onConflict: "event_id", ignoreDuplicates: true }));
  }

  async function applyStatus(op: string, s: ConnectedAccountSnapshot, at: Date): Promise<ApplyOutcome> {
    const { data } = await exec(
      op,
      client
        .from(STRIPE_CONNECT_ACCOUNTS_TABLE)
        .update(statusColumns(s, at))
        .eq("account_id", s.accountId)
        .is("disconnected_at", null)
        .lte("status_at", at.toISOString())
        .select("account_id"),
    );
    if (Array.isArray(data) && data.length > 0) return "applied";
    return (await byAccount(op, s.accountId)) ? "stale" : "unknown_account";
  }

  return {
    async forTenant(slug) {
      const op = "stripeConnect.forTenant";
      const id = await tenantId(op, slug).catch((e: unknown) => {
        if (e instanceof DbError && e.kind === "not_found") return null;
        throw e;
      });
      if (id === null) return null;
      const { data } = await exec(op, client.from(STRIPE_CONNECT_ACCOUNTS_TABLE).select(COLS).eq("tenant_id", id).maybeSingle());
      return data === null || data === undefined ? null : toRow(parse(op, Raw, data));
    },

    async saveAccount(slug, s, at) {
      const op = "stripeConnect.saveAccount";
      const id = await tenantId(op, slug);
      const { data: existing } = await exec(op, client.from(STRIPE_CONNECT_ACCOUNTS_TABLE).select(COLS).eq("tenant_id", id).maybeSingle());
      const current = existing === null || existing === undefined ? null : toRow(parse(op, Raw, existing));
      if (current && current.accountId === s.accountId) return current;
      if (current && !current.disconnectedAt) throw new DbError("conflict", op, {}, "The tenant already holds a live connected account.");
      const columns = { account_id: s.accountId, livemode: s.livemode, connected_at: at.toISOString(), disconnected_at: null, ...statusColumns(s, at) };
      const query = current
        ? client.from(STRIPE_CONNECT_ACCOUNTS_TABLE).update(columns).eq("tenant_id", id).not("disconnected_at", "is", null).select(COLS).single()
        : client.from(STRIPE_CONNECT_ACCOUNTS_TABLE).insert({ tenant_id: id, ...columns }).select(COLS).single();
      const { data } = await exec(op, query);
      return toRow(parse(op, Raw, data));
    },

    async applyRead(s, at) {
      return applyStatus("stripeConnect.applyRead", s, at);
    },

    async applyEvent(eventId, s, occurredAt) {
      const op = "stripeConnect.applyEvent";
      if (await seen(op, eventId)) return "duplicate";
      const outcome = await applyStatus(op, s, occurredAt);
      await record(op, eventId, s.accountId, "account.updated");
      return outcome;
    },

    async applyDisconnect(eventId, accountId, occurredAt) {
      const op = "stripeConnect.applyDisconnect";
      if (await seen(op, eventId)) return "duplicate";
      const { data } = await exec(
        op,
        client
          .from(STRIPE_CONNECT_ACCOUNTS_TABLE)
          .update({ disconnected_at: occurredAt.toISOString(), charges_enabled: false, payouts_enabled: false })
          .eq("account_id", accountId)
          .is("disconnected_at", null)
          .select("account_id"),
      );
      const outcome: ApplyOutcome = Array.isArray(data) && data.length > 0 ? "applied" : (await byAccount(op, accountId)) ? "stale" : "unknown_account";
      await record(op, eventId, accountId, "account.application.deauthorized");
      return outcome;
    },

    async all() {
      const op = "stripeConnect.all";
      const { data } = await exec(op, client.from(STRIPE_CONNECT_ACCOUNTS_TABLE).select(COLS).order("connected_at", { ascending: false }).limit(500));
      return parse(op, z.array(Raw), data ?? []).map(toRow);
    },
  };
}

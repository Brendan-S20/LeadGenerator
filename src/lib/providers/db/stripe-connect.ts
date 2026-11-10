/**
 * The connected Stripe account per tenant (issue #174, ADR-0051, migration
 * 0055). Service role only: an owner session never reads or writes these rows
 * (0055 drops every client grant, the 0046 pattern). The owner sees a status
 * word on /account, derived here, and never the account id.
 *
 * Dedupe. Every applied webhook event id is recorded, so a replay of the same
 * delivery changes nothing. Ordering. A status from an event older than the
 * one already applied is skipped, so Stripe's out-of-order deliveries cannot
 * roll a status back. A disconnect is final for that account id: a later
 * `account.updated` for it changes nothing.
 */

import type { ConnectedAccountSnapshot } from "@/lib/providers/billing/stripe-connect";

export const STRIPE_CONNECT_ACCOUNTS_TABLE = "stripe_connect_accounts";
export const STRIPE_CONNECT_EVENTS_TABLE = "stripe_connect_events";

export type ConnectStatus = "not_connected" | "onboarding_incomplete" | "charges_enabled" | "payouts_enabled" | "disconnected";

export const CONNECT_STATUSES: readonly ConnectStatus[] = Object.freeze(["not_connected", "onboarding_incomplete", "charges_enabled", "payouts_enabled", "disconnected"]);

export interface ConnectAccountRow {
  readonly tenantSlug: string;
  readonly accountId: string;
  readonly chargesEnabled: boolean;
  readonly payoutsEnabled: boolean;
  readonly detailsSubmitted: boolean;
  readonly disabledReason: string | null;
  readonly livemode: boolean;
  readonly connectedAt: Date;
  /** When the status columns were last set, by Stripe's clock for an event, ours for a read. */
  readonly statusAt: Date;
  readonly disconnectedAt: Date | null;
}

/** The five states /account and /ops show. `payouts_enabled` implies charges too. */
export function connectStatusOf(row: ConnectAccountRow | null): ConnectStatus {
  if (!row) return "not_connected";
  if (row.disconnectedAt) return "disconnected";
  if (row.chargesEnabled && row.payoutsEnabled) return "payouts_enabled";
  if (row.chargesEnabled) return "charges_enabled";
  return "onboarding_incomplete";
}

export type ApplyOutcome = "applied" | "duplicate" | "stale" | "unknown_account";

export interface ConnectStore {
  /** The tenant's current row, or null. Called with the signed-in owner's own slug only. */
  forTenant(tenantSlug: string): Promise<ConnectAccountRow | null>;
  /** A new account for the tenant, replacing a disconnected one. Refuses (throws) while a live row holds a different account. */
  saveAccount(tenantSlug: string, snapshot: ConnectedAccountSnapshot, at: Date): Promise<ConnectAccountRow>;
  /** A status read straight from Stripe (the owner's return). Not an event, so no dedupe key. */
  applyRead(snapshot: ConnectedAccountSnapshot, at: Date): Promise<ApplyOutcome>;
  /** A signed `account.updated`. */
  applyEvent(eventId: string, snapshot: ConnectedAccountSnapshot, occurredAt: Date): Promise<ApplyOutcome>;
  /** A signed `account.application.deauthorized`. */
  applyDisconnect(eventId: string, accountId: string, occurredAt: Date): Promise<ApplyOutcome>;
  /** Every row, newest first, for /ops. */
  all(): Promise<ConnectAccountRow[]>;
}

export function memoryConnectStore(): ConnectStore & { readonly seen: ReadonlySet<string> } {
  const rows = new Map<string, ConnectAccountRow>();
  const seen = new Set<string>();
  const byAccount = (accountId: string) => [...rows.values()].find((r) => r.accountId === accountId) ?? null;

  function status(row: ConnectAccountRow, s: ConnectedAccountSnapshot, at: Date): ConnectAccountRow {
    return { ...row, chargesEnabled: s.chargesEnabled, payoutsEnabled: s.payoutsEnabled, detailsSubmitted: s.detailsSubmitted, disabledReason: s.disabledReason, statusAt: at };
  }

  function apply(snapshot: ConnectedAccountSnapshot, at: Date): ApplyOutcome {
    const row = byAccount(snapshot.accountId);
    if (!row) return "unknown_account";
    if (row.disconnectedAt || at.getTime() < row.statusAt.getTime()) return "stale";
    rows.set(row.tenantSlug, status(row, snapshot, at));
    return "applied";
  }

  return {
    seen,
    async forTenant(slug) {
      return rows.get(slug) ?? null;
    },
    async saveAccount(slug, snapshot, at) {
      const current = rows.get(slug);
      if (current && !current.disconnectedAt && current.accountId !== snapshot.accountId) throw new Error("stripe_connect: the tenant already holds a live connected account");
      const other = byAccount(snapshot.accountId);
      if (other && other.tenantSlug !== slug) throw new Error("stripe_connect: that account belongs to another tenant");
      if (current && current.accountId === snapshot.accountId) return current;
      const row: ConnectAccountRow = {
        tenantSlug: slug,
        accountId: snapshot.accountId,
        chargesEnabled: snapshot.chargesEnabled,
        payoutsEnabled: snapshot.payoutsEnabled,
        detailsSubmitted: snapshot.detailsSubmitted,
        disabledReason: snapshot.disabledReason,
        livemode: snapshot.livemode,
        connectedAt: at,
        statusAt: at,
        disconnectedAt: null,
      };
      rows.set(slug, row);
      return row;
    },
    async applyRead(snapshot, at) {
      return apply(snapshot, at);
    },
    async applyEvent(eventId, snapshot, occurredAt) {
      if (seen.has(eventId)) return "duplicate";
      const outcome = apply(snapshot, occurredAt);
      seen.add(eventId);
      return outcome;
    },
    async applyDisconnect(eventId, accountId, occurredAt) {
      if (seen.has(eventId)) return "duplicate";
      const row = byAccount(accountId);
      seen.add(eventId);
      if (!row) return "unknown_account";
      if (row.disconnectedAt) return "stale";
      rows.set(row.tenantSlug, { ...row, disconnectedAt: occurredAt, chargesEnabled: false, payoutsEnabled: false });
      return "applied";
    },
    async all() {
      return [...rows.values()].sort((a, b) => b.connectedAt.getTime() - a.connectedAt.getTime());
    },
  };
}

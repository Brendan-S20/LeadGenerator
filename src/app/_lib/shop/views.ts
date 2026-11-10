import { connectStatusOf, CONNECT_STATUSES, type ConnectStatus, type ConnectStore } from "@/lib/providers/db/stripe-connect";
import { shopEnabled } from "./flag";

/**
 * What /account and /ops show for Stripe Connect (issue #174). Both read the
 * store only and never call Stripe. With SHOP_ENABLED off both answer before
 * reading anything.
 *
 * The owner's view carries a status word and nothing else: no account id, no
 * Stripe field. The id is the platform's key into the business's Stripe
 * account and stays server side (migration 0055, service role only).
 */

export type OwnerConnectView =
  | { readonly kind: "hidden" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "ready"; readonly status: ConnectStatus; readonly needsInfo: boolean };

export async function ownerConnectView(tenantSlug: string, deps: { readonly store: ConnectStore | null; readonly enabled?: boolean }): Promise<OwnerConnectView> {
  if (!(deps.enabled ?? shopEnabled())) return { kind: "hidden" };
  if (!deps.store) return { kind: "unavailable" };
  const row = await deps.store.forTenant(tenantSlug);
  const status = connectStatusOf(row);
  return { kind: "ready", status, needsInfo: status !== "disconnected" && row !== null && row.disabledReason !== null };
}

export interface OpsConnectRow {
  readonly tenantSlug: string;
  readonly accountId: string;
  readonly status: ConnectStatus;
  readonly disabledReason: string | null;
  readonly livemode: boolean;
  readonly connectedAt: Date;
  readonly statusAt: Date;
  readonly disconnectedAt: Date | null;
}

export type OpsConnectView =
  | { readonly kind: "off" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "rows"; readonly rows: readonly OpsConnectRow[]; readonly counts: Readonly<Record<ConnectStatus, number>> };

export async function opsConnectView(deps: { readonly store: ConnectStore | null; readonly enabled?: boolean }): Promise<OpsConnectView> {
  if (!(deps.enabled ?? shopEnabled())) return { kind: "off" };
  if (!deps.store) return { kind: "unavailable" };
  const counts = Object.fromEntries(CONNECT_STATUSES.map((s) => [s, 0])) as Record<ConnectStatus, number>;
  const rows = (await deps.store.all()).map((r): OpsConnectRow => {
    const status = connectStatusOf(r);
    counts[status]++;
    return { tenantSlug: r.tenantSlug, accountId: r.accountId, status, disabledReason: r.disabledReason, livemode: r.livemode, connectedAt: r.connectedAt, statusAt: r.statusAt, disconnectedAt: r.disconnectedAt };
  });
  return { kind: "rows", rows, counts };
}

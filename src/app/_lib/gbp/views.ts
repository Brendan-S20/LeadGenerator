import { GBP_ENABLED } from "./flag";
import { removalDueBy } from "./manager";
import type { OwnerManagerStatus } from "./manager-copy";
import type { GbpStore, ManagerDeclineReason, ManagerFailure, ManagerInvite, ManagerInviteState } from "./store";

/**
 * What /account and /ops show for the Business Profile manager model. Both
 * read the store only; neither calls Google. While `GBP_ENABLED` is false
 * both answer before reading anything: the owner sees nothing, ops sees one
 * line saying it is off.
 */

export type OwnerManagerView =
  | { readonly kind: "hidden" }
  | { readonly kind: "unavailable" }
  | {
      readonly kind: "ready";
      readonly status: OwnerManagerStatus;
      readonly inviteEmail: string;
      readonly declineReason: ManagerDeclineReason | null;
      readonly since: Date | null;
    };

export function ownerStatusOf(invite: ManagerInvite | null): OwnerManagerStatus {
  if (!invite) return "not_started";
  if (invite.state === "accepted") return invite.removeRequestedAt ? "removing" : "accepted";
  if (invite.state === "declined" && invite.removeRequestedAt && !invite.removedAt) return "removing";
  return invite.state;
}

export async function ownerManagerView(
  tenantSlug: string,
  deps: { enabled?: boolean; store: GbpStore | null; inviteEmail: string | null },
): Promise<OwnerManagerView> {
  if (!(deps.enabled ?? GBP_ENABLED)) return { kind: "hidden" };
  if (!deps.store || !deps.inviteEmail) return { kind: "unavailable" };
  const invite = await deps.store.latestInvite(tenantSlug);
  const status = ownerStatusOf(invite);
  const since = !invite
    ? null
    : status === "accepted"
      ? invite.acceptedAt
      : status === "declined"
        ? invite.declinedAt
        : status === "removing"
          ? invite.removeRequestedAt
          : status === "removed"
            ? invite.removedAt
            : invite.invitedAt;
  return { kind: "ready", status, inviteEmail: deps.inviteEmail, declineReason: status === "declined" ? invite!.declineReason : null, since };
}

export interface OpsManagerRow {
  readonly tenantSlug: string;
  readonly state: ManagerInviteState;
  readonly invitedAt: Date;
  readonly googleInvitation: string | null;
  readonly locationId: string | null;
  readonly acceptedAt: Date | null;
  readonly declineReason: ManagerDeclineReason | null;
  readonly removeRequestedAt: Date | null;
  /** INV-5: seven business days from the request. */
  readonly removalDueBy: Date | null;
  readonly removalOverdue: boolean;
  readonly failure: ManagerFailure | null;
  readonly failureAt: Date | null;
  readonly failureKind: string | null;
}

export type OpsManagerView =
  | { readonly kind: "off" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "rows"; readonly rows: readonly OpsManagerRow[]; readonly counts: Readonly<Record<ManagerInviteState, number>>; readonly failing: number; readonly overdue: number };

export async function opsManagerView(deps: { enabled?: boolean; store: GbpStore | null; now?: Date }): Promise<OpsManagerView> {
  if (!(deps.enabled ?? GBP_ENABLED)) return { kind: "off" };
  if (!deps.store) return { kind: "unavailable" };
  const now = deps.now ?? new Date();
  const counts: Record<ManagerInviteState, number> = { invited: 0, pending: 0, accepted: 0, declined: 0, removed: 0 };
  const rows = (await deps.store.invites()).map((i): OpsManagerRow => {
    counts[i.state]++;
    const due = i.removeRequestedAt && !i.removedAt ? removalDueBy(i.removeRequestedAt) : null;
    return {
      tenantSlug: i.tenantSlug,
      state: i.state,
      invitedAt: i.invitedAt,
      googleInvitation: i.googleInvitation,
      locationId: i.ref?.locationId ?? null,
      acceptedAt: i.acceptedAt,
      declineReason: i.declineReason,
      removeRequestedAt: i.removeRequestedAt,
      removalDueBy: due,
      removalOverdue: due !== null && due.getTime() < now.getTime(),
      failure: i.lastFailure,
      failureAt: i.lastFailureAt,
      failureKind: i.lastFailureKind,
    };
  });
  // Failing and overdue first, then newest.
  const rank = (r: OpsManagerRow) => (r.removalOverdue ? 0 : r.failure ? 1 : 2);
  const sorted = rows.map((r, i) => ({ r, i })).sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i).map((x) => x.r);
  return { kind: "rows", rows: sorted, counts, failing: rows.filter((r) => r.failure).length, overdue: rows.filter((r) => r.removalOverdue).length };
}

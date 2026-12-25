import { PROFILE_FIELD_LABEL, type ProfileField } from "@/lib/providers/gbp";
import { noticeApproved } from "@/app/_lib/owner-notices/gate";
import { CONSENT_COPY_STATUS, GBP_CONNECT_CLASSES, SITE_REVIEWS_CLASS, type GbpConnectClass } from "./consent";
import { siteReviewsRefused } from "./health";
import { holdsAnotherLocation, removalDueBy } from "./manager";
import type { OwnerManagerStatus } from "./manager-copy";
import { latestPerLocation, PROFILE_SYNC_ACTION, type ActionLogRow, type GbpStore, ManagerDeclineReason, ManagerFailure, ManagerInvite, ManagerInviteState } from "./store";
import { gbpAnyOn, gbpOn } from "@/app/_lib/test-site/switch";

/**
 * What /account and /ops show for the Business Profile manager model. Both
 * read the store only; neither calls Google. While `GBP_ENABLED` is false
 * both answer before reading anything: the owner sees nothing, ops sees one
 * line saying it is off.
 */

export type OwnerManagerView =
  | {
      readonly kind: "hidden";
      /** The plan refuses a new invitation and none is open, so a refused post may still be answered. */
      readonly planRefused?: true;
    }
  | { readonly kind: "unavailable" }
  | {
      readonly kind: "ready";
      readonly status: OwnerManagerStatus;
      readonly inviteEmail: string;
      readonly declineReason: ManagerDeclineReason | null;
      readonly since: Date | null;
      /** Whether the connect steps and consent form may show. */
      readonly canConnect: boolean;
      /** Which boxes the consent form offers, when not all of `GBP_CONNECT_CLASSES`. */
      readonly classes?: readonly GbpConnectClass[];
      /** An open invitation the plan does not allow us to accept. */
      readonly onHold?: true;
      /** A `removed` invitation never recorded as accepted: see `MANAGER_UNACCEPTED_LINE`. */
      readonly unaccepted?: "cancelled" | "unproven";
      readonly planRefused?: true;
    };

export interface OwnerManagerDeps {
  readonly enabled?: boolean;
  readonly store: GbpStore | null;
  readonly inviteEmail: string | null;
  /** The plan check (`gbpPlanAllows`). False still shows, and lets go of, what is already connected. */
  readonly connectAllowed: boolean;
  /** Tests only: offer what the unapproved wording or change email would hide. */
  readonly allowDraftCopy?: boolean;
  readonly packOf?: (slug: string) => Promise<string | null>;
  /** For tests of locations connected before a second one was refused; no production caller passes it. */
  readonly allowSecondLocation?: boolean;
}

export function ownerStatusOf(invite: ManagerInvite | null): OwnerManagerStatus {
  if (!invite) return "not_started";
  if (invite.state === "accepted") return invite.removeRequestedAt ? "removing" : "accepted";
  if (invite.state === "declined" && invite.removeRequestedAt && !invite.removedAt) return "removing";
  if (invite.state === "pending" && invite.removeRequestedAt && !invite.removedAt) return "removing";
  return invite.state;
}

export async function ownerManagerView(
  tenantSlug: string,
  deps: OwnerManagerDeps,
  locationPosition = 1,
): Promise<OwnerManagerView> {
  if (!(deps.enabled ?? gbpOn(tenantSlug))) return { kind: "hidden" };
  // No connect entry the server would refuse: the plan, and consent wording a grant may quote (issue #64).
  // Nor a second location, which `recordInviteSent` refuses while grants are per business.
  const second = !deps.allowSecondLocation && locationPosition !== 1;
  let canConnect = !second && deps.connectAllowed && (CONSENT_COPY_STATUS === ("approved" as string) || deps.allowDraftCopy === true);
  const refused = deps.connectAllowed ? {} : ({ planRefused: true } as const);
  if (!deps.store || !deps.inviteEmail) return canConnect ? { kind: "unavailable" } : { kind: "hidden", ...refused };
  const invite = await deps.store.latestInvite(tenantSlug, locationPosition);
  const status = ownerStatusOf(invite);
  if (canConnect && !deps.allowSecondLocation) canConnect = !holdsAnotherLocation(latestPerLocation(await deps.store.tenantInvites(tenantSlug)), locationPosition);
  if (!canConnect && (status === "not_started" || status === "declined")) return { kind: "hidden", ...refused };
  const open = status === "invited" || status === "pending";
  const plan = deps.connectAllowed || status === "accepted" ? {} : open ? ({ onHold: true } as const) : refused;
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
  const unaccepted =
    status === "removed" && !invite!.acceptedAt
      ? ({ unaccepted: invite!.googleInvitation === null && !invite!.ref ? "cancelled" : "unproven" } as const)
      : {};
  // A health practice is not offered website reviews (INV-12). An unreadable pack hides the box too.
  // Profile changes are not offered while their change email is unapproved (INV-2).
  const noReviews = canConnect && (await siteReviewsRefused(tenantSlug, deps.packOf).catch(() => true));
  const noProfile = canConnect && !deps.allowDraftCopy && !noticeApproved("gbp_change");
  const classes =
    noReviews || noProfile
      ? { classes: GBP_CONNECT_CLASSES.filter((c) => !(noReviews && c === SITE_REVIEWS_CLASS) && !(noProfile && c === "profile_info")) }
      : {};
  return { kind: "ready", ...classes, status, inviteEmail: deps.inviteEmail, declineReason: status === "declined" ? invite!.declineReason : null, since, canConnect, ...plan, ...unaccepted };
}

/**
 * Location 2's own step (issue #474), or null for no section. `offer` is
 * whether the owner may invite for it now (LOCATIONS_LIVE and location 2
 * saved). Access still held or being removed shows whatever `offer` says, so
 * the owner can always take it back (INV-5).
 */
export async function ownerSecondManagerView(
  tenantSlug: string,
  deps: OwnerManagerDeps,
  offer: boolean,
): Promise<OwnerManagerView | null> {
  const view = await ownerManagerView(tenantSlug, deps, 2);
  if (view.kind === "hidden") return view.planRefused ? view : null;
  if (view.kind === "unavailable") return offer ? view : null;
  if (offer || ["invited", "pending", "accepted", "removing"].includes(view.status)) return view;
  return view.planRefused ? { kind: "hidden", planRefused: true } : null;
}

export interface OpsManagerRow {
  readonly tenantSlug: string;
  /** Absent reads as location 1. */
  readonly locationPosition?: number;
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

/** One write to an owner's profile, from our own `action_log` row. */
export interface OpsWriteRow {
  readonly tenantSlug: string;
  readonly performedAt: Date;
  /** Which fields changed, or that a post or a review reply went up. Names only, no values. */
  readonly what: string;
  /** When the owner notice went (INV-2), or null. */
  readonly notifiedAt: Date | null;
  /** No notice 36 hours after the write. */
  readonly noticeLate: boolean;
}

export const OPS_WRITES_LIMIT = 50;
const NOTICE_LATE_MS = 36 * 3_600_000;

function writeLabel(row: ActionLogRow): string {
  if (row.action === "replyToReview") return "Review reply";
  if (row.action !== PROFILE_SYNC_ACTION) return "Google post";
  const changes = (row.payload as { changes?: Array<{ field: ProfileField }> } | null)?.changes;
  const names = Array.isArray(changes) ? changes.map((c) => PROFILE_FIELD_LABEL[c.field] ?? c.field) : [];
  return names.length > 0 ? names.join(", ") : "Profile update";
}

async function recentWriteRows(store: GbpStore, now: Date, shown: (slug: string) => boolean): Promise<OpsWriteRow[]> {
  return (await store.recentWrites(OPS_WRITES_LIMIT)).filter((r) => shown(r.tenantSlug)).map((r) => ({
    tenantSlug: r.tenantSlug,
    performedAt: r.performedAt,
    what: writeLabel(r),
    notifiedAt: r.notifiedAt,
    noticeLate: !r.notifiedAt && now.getTime() - r.performedAt.getTime() > NOTICE_LATE_MS,
  }));
}

export type OpsManagerView =
  | { readonly kind: "off" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "rows"; readonly rows: readonly OpsManagerRow[]; readonly counts: Readonly<Record<ManagerInviteState, number>>; readonly failing: number; readonly overdue: number; readonly writes: readonly OpsWriteRow[] | null };

export async function opsManagerView(deps: { enabled?: boolean; store: GbpStore | null; now?: Date }): Promise<OpsManagerView> {
  if (!(deps.enabled ?? gbpAnyOn())) return { kind: "off" };
  if (!deps.store) return { kind: "unavailable" };
  const now = deps.now ?? new Date();
  const counts: Record<ManagerInviteState, number> = { invited: 0, pending: 0, accepted: 0, declined: 0, removed: 0 };
  const rows = (await deps.store.invites()).filter((i) => deps.enabled ?? gbpOn(i.tenantSlug)).map((i): OpsManagerRow => {
    counts[i.state]++;
    const due = i.removeRequestedAt && !i.removedAt ? removalDueBy(i.removeRequestedAt) : null;
    return {
      tenantSlug: i.tenantSlug,
      locationPosition: i.locationPosition,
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
  // A failed log read must not hide the invitations: null draws its own line.
  const writes = await recentWriteRows(deps.store, now, (slug) => deps.enabled ?? gbpOn(slug)).catch(() => null);
  return { kind: "rows", writes, rows: sorted, counts, failing: rows.filter((r) => r.failure).length, overdue: rows.filter((r) => r.removalOverdue).length };
}

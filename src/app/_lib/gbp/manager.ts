import { GbpError, type GbpManagerProvider } from "@/lib/providers/gbp";
import type { GbpLocationRef, GbpProvider } from "@/lib/providers/types";
import { noticeApproved } from "@/app/_lib/owner-notices/gate";
import { CONSENT_COPY_STATUS, GBP_CONNECT_CLASSES, GBP_CONSENT_WORDING, type GbpConnectClass, SITE_REVIEWS_CLASS } from "./consent";
import { latestPerLocation, OPEN_INVITE_STATES, type GbpStore, type ManagerDeclineReason, type ManagerInvite, type ManagerInvitePatch, type ManagerInviteState } from "./store";
import { gbpPlanAllows, type GbpPlanOf } from "./plan";
import { liveManagerAdapters } from "./wiring";
import { forgetDriftItems, type DriftItemStore } from "./drift";
import { appDriftItemStoreOrNull } from "./drift-items";
import { siteReviewsRefused } from "./health";
import { purgeTenantCache } from "@/app/_lib/tenant-cache";
import { gbpAnyOn, gbpOn } from "@/app/_lib/test-site/switch";
import type { LastReadDeps } from "@/app/_lib/review-replies/last-read";
import type { OutboxStore } from "@/app/_lib/owner-notices/outbox";

/**
 * The Business Profile manager model (compliance finding 4 on PR #147).
 * Brendan decided on 2026-11-10 at 1:46 AM ET, relayed by Helm: "Build the
 * Google Business Profile manager model". INV-5 and PRD 5.2 consent moment
 * one: the client owns or co-owns the profile at all times, and CustomerReady
 * asks for Manager access, never Owner.
 *
 *   1. The owner invites CustomerReady's own Google account as Manager on
 *      their profile, from Google's own screen, and tells us they sent it
 *      (`recordInviteSent`). That records the consent grants they ticked.
 *   2. The poller lists invitations sent to our account, matches one to the
 *      tenant, refuses any role but Manager, accepts it as our account, and
 *      checks the location and that the client still owns it
 *      (`pollManagerInvitations`, `verifyManagerAccess`).
 *   3. Disconnect revokes our side first, then takes our account off the
 *      profile (`disconnectManager`). It is not behind the flag (INV-5), and
 *      a failed removal is retried (`retryManagerRemovals`) and shown on /ops
 *      against its seven-business-day deadline.
 *
 * Each location (issue #474) has its own invitation, connection and removal:
 * `locationPosition` is `business_locations.position`, 1 to 5. Consent grants
 * stay per tenant.
 *
 * We never request, hold or use the signing owner's own OAuth token, which
 * carries owner powers over every location that owner manages.
 *
 * `enabled` and `adapters` are for tests only; `flag-guard.test.ts` fails if
 * a production caller passes either.
 */

export interface ManagerAdapters {
  readonly manager: GbpManagerProvider;
  readonly gbp: GbpProvider;
}

export interface ManagerLog {
  readonly event: "gbp.manager.declined" | "gbp.manager.accept_failed" | "gbp.manager.remove_failed" | "gbp.manager.unmatched" | "gbp.manager.unresolved" | "gbp.manager.plan_held";
  readonly tenantSlug?: string;
  readonly invitation?: string;
  readonly reason?: string;
}

export function defaultManagerLog(event: ManagerLog): void {
  console.warn(JSON.stringify(event));
}

interface BaseDeps {
  readonly enabled?: boolean;
  readonly store: GbpStore;
  readonly now?: () => Date;
}

export interface PollDeps extends BaseDeps {
  /** Builds the adapters with CustomerReady's manager credential. Tests pass fakes; production falls back to the live adapters, after the flag check. */
  readonly adapters?: () => ManagerAdapters;
  /**
   * That location's confirmed business name (`business_facts.displayName` for
   * location 1, the location row's name after), compared in memory with the
   * invitation's location title.
   */
  readonly businessNameOf: (tenantSlug: string, locationPosition: number) => Promise<string | null>;
  /** The plan now. An invitation is only accepted while `gbpPlanAllows`; disconnect and removal never ask. */
  readonly planOf: GbpPlanOf;
  readonly log?: (event: ManagerLog) => void;
}

export type DisconnectDeps = Omit<PollDeps, "enabled" | "businessNameOf" | "planOf"> & {
  /** Tests: what the last read of an unconfirmed review reply runs on (issue #69). */
  readonly lastRead?: Omit<LastReadDeps, "gbpStore">;
  /** Where the drift items go from (INV-6). Omitted: the app's store. */
  readonly items?: DriftItemStore | null;
  /** Tests: the edge cache purge. */
  readonly purgeTag?: (tag: string) => Promise<void>;
  /**
   * True only when the owner asked for this disconnect themselves. It alone may
   * tell them a reply was left unconfirmed (issue #69); the end of a plan does not.
   */
  readonly byOwner?: boolean;
  /** Tests: where that notice is queued. */
  readonly outbox?: OutboxStore | null;
};

const safeLog = (deps: { log?: (e: ManagerLog) => void }, event: ManagerLog) => {
  try {
    (deps.log ?? defaultManagerLog)(event);
  } catch {
    // A failing logger never changes an outcome.
  }
};

/** Builds the adapters once, on first use, so a path that needs none builds none. */
function lazyAdapters(make: (() => ManagerAdapters) | undefined): () => ManagerAdapters {
  let built: ManagerAdapters | null = null;
  return () => (built ??= (make ?? liveManagerAdapters)());
}

/** Lowercase, punctuation to spaces, one space between words. Compared in memory only, never stored. */
export function normalizeBusinessName(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9&]+/g, " ")
    .trim();
}

// ------------------------------------------------------------ 1. the owner

export type InviteSentResult =
  | { ok: true; invite: ManagerInvite; grantIds: string[] }
  | { ok: false; reason: "disabled" | "plan" | "copy_not_approved" | "already_open" | "other_pending" | "bad_location" };

/** Another location has a connection or an invitation that is not on its way out. */
export function holdsAnotherLocation(latest: readonly ManagerInvite[], locationPosition: number): boolean {
  return latest.some((i) => i.locationPosition !== locationPosition && OPEN_INVITE_STATES.includes(i.state) && !i.removeRequestedAt);
}

/**
 * The owner says they sent the invitation from Google's screen. Records it as
 * `invited`, and one consent grant per class they ticked with the exact words
 * shown (INV-1, compliance finding 3). Nothing is granted for none ticked.
 * No call to Google: the invitation is Google's, sent by the owner.
 *
 * A health practice's `site_reviews` is not accepted (`health.ts`). A grant
 * left from an earlier attempt, for a box not ticked now, is revoked, unless
 * another location is still connected or invited and holds it.
 *
 * A real submission refuses while the consent wording is a draft, because a
 * grant's evidence must be approved words. It also refuses a ticked
 * `profile_info` while the change email it promises is unapproved (INV-2); a
 * grant already on file is left as it is. `allowDraftCopy` is for the tests
 * only and skips both refusals.
 */
export async function recordInviteSent(
  args: { tenantSlug: string; invitedBy: string; classes: readonly GbpConnectClass[]; locationPosition?: number; allowDraftCopy?: boolean },
  deps: BaseDeps & {
    readonly packOf?: (slug: string) => Promise<string | null>;
    readonly items?: DriftItemStore | null;
    /** For tests of locations connected before the refusal below; no production caller passes it. */
    readonly allowSecondLocation?: boolean;
  },
): Promise<InviteSentResult> {
  if (!(deps.enabled ?? gbpOn(args.tenantSlug))) return { ok: false, reason: "disabled" };
  if (CONSENT_COPY_STATUS !== ("approved" as string) && !args.allowDraftCopy) return { ok: false, reason: "copy_not_approved" };
  const noNotice = !args.allowDraftCopy && !noticeApproved("gbp_change");
  if (noNotice && args.classes.includes("profile_info")) return { ok: false, reason: "copy_not_approved" };
  const now = deps.now?.() ?? new Date();
  const locationPosition = args.locationPosition ?? 1;
  if (!Number.isInteger(locationPosition) || locationPosition < 1 || locationPosition > 5) return { ok: false, reason: "bad_location" };
  const latest = latestPerLocation(await deps.store.tenantInvites(args.tenantSlug));
  const open = latest.find((i) => i.locationPosition === locationPosition);
  // An accepted one stays open until Google confirms our removal.
  if (open && OPEN_INVITE_STATES.includes(open.state)) return { ok: false, reason: "already_open" };
  // Grants are per business, so one location's ticks would cover another: no second one until they are per location.
  if (!deps.allowSecondLocation && (locationPosition !== 1 || holdsAnotherLocation(latest, locationPosition))) return { ok: false, reason: "bad_location" };
  // Google's invitation names a title only, and two locations often share one:
  // one invitation per tenant waits for acceptance at a time, so it is never guessed.
  if (latest.some((i) => i.state === "invited" || i.state === "pending")) return { ok: false, reason: "other_pending" };
  const health = await siteReviewsRefused(args.tenantSlug, deps.packOf);
  const ticked = GBP_CONNECT_CLASSES.filter((c) => args.classes.includes(c) && !(health && c === SITE_REVIEWS_CLASS));
  const elsewhere =
    holdsAnotherLocation(latest, locationPosition) ||
    (await deps.store.connections(args.tenantSlug)).some((c) => !c.revokedAt);
  // A box that was not offered is no answer, so a grant for it stays.
  const leftover = GBP_CONNECT_CLASSES.filter((c) => !ticked.includes(c) && !(noNotice && c === "profile_info") && (!elsewhere || (health && c === SITE_REVIEWS_CLASS)));
  // Revoked before anything is recorded, so a failure here leaves no new invitation.
  if (leftover.length > 0) await deps.store.revokeGrants(args.tenantSlug, leftover, now);
  if (leftover.includes("profile_info")) await forgetDriftItems(itemsOf(deps.items), args.tenantSlug);
  const invite = await deps.store.saveInvite({ tenantSlug: args.tenantSlug, invitedBy: args.invitedBy, invitedAt: now, locationPosition });
  const grantIds: string[] = [];
  for (const cls of ticked) {
    const g = await deps.store.grant({ tenantSlug: args.tenantSlug, class: cls, grantedBy: args.invitedBy, grantedAt: now, method: "portal_toggle", evidence: GBP_CONSENT_WORDING[cls] });
    grantIds.push(g.id);
  }
  return { ok: true, invite, grantIds };
}

/**
 * The owner's own "I sent it" click: `recordInviteSent` behind the plan check
 * (`gbpPlanAllows`). The plan is read here, on the server, and only once the
 * flag is on.
 */
export async function recordOwnerInvite(args: Parameters<typeof recordInviteSent>[0], deps: BaseDeps & { readonly planOf: GbpPlanOf }): Promise<InviteSentResult> {
  if (!(deps.enabled ?? gbpOn(args.tenantSlug))) return { ok: false, reason: "disabled" };
  if (!gbpPlanAllows(await deps.planOf(args.tenantSlug))) return { ok: false, reason: "plan" };
  return recordInviteSent(args, deps);
}

// --------------------------------------------------------- 2. the poller

export type PollResult =
  | { status: "disabled" }
  | { status: "polled"; accepted: number; declined: number; unmatched: number; failed: number };

const refusable = (e: unknown) => e instanceof GbpError && (e.kind === "not_found" || e.kind === "unauthorized" || e.kind === "invalid_request");

export type AccessCheck = { ok: true } | { ok: false; reason: Exclude<ManagerDeclineReason, "location_taken"> };

/**
 * The checks the old owner-token connect made (keeper item 5 and its
 * follow-ups on PR #147), now read with CustomerReady's manager credential:
 * the location is readable, it is filed under our manager account, our
 * account holds it as Manager (never Owner, INV-5), and someone other than us
 * still owns it (the client owns or co-owns at all times, INV-5).
 * A non-refusal error (Google down, rate limited) is thrown for the caller to
 * retry.
 */
export async function verifyManagerAccess(ref: GbpLocationRef, adapters: ManagerAdapters): Promise<AccessCheck> {
  try {
    await adapters.gbp.getLocation(ref);
  } catch (e) {
    if (refusable(e)) return { ok: false, reason: "location_not_accessible" };
    throw e;
  }
  let held: boolean;
  try {
    held = await adapters.gbp.accountHoldsLocation(ref);
  } catch (e) {
    if (refusable(e)) return { ok: false, reason: "account_not_accessible" };
    throw e;
  }
  if (!held) return { ok: false, reason: "account_mismatch" };
  let admins;
  try {
    admins = await adapters.manager.listLocationAdmins(ref.locationId);
  } catch (e) {
    if (refusable(e)) return { ok: false, reason: "location_not_accessible" };
    throw e;
  }
  const me = `accounts/${adapters.manager.managerAccountId}`;
  const ours = admins.find((a) => a.account === me);
  if (!ours || ours.pending) return { ok: false, reason: "location_not_accessible" };
  if (ours.role !== "MANAGER") return { ok: false, reason: "not_manager_role" };
  const owners = admins.filter((a) => a.account !== me && !a.pending && (a.role === "PRIMARY_OWNER" || a.role === "OWNER"));
  if (owners.length === 0) return { ok: false, reason: "no_owner" };
  return { ok: true };
}

/**
 * One pass over the invitations Google lists for our manager account. Run
 * daily by `/api/cron/gbp-manager` (compliance finding 3 on PR #199), which
 * gets `disabled` back while the flag is off.
 * Polling, not a webhook: the Account Management API has no push for
 * invitations.
 *
 * An invitation is not accepted unless the plan allows it (`gbpPlanAllows`).
 * One held for that reason is left untouched at Google and on the record, is
 * logged `plan_held` on each pass, and is accepted if the plan comes back. A
 * plan that cannot be read accepts nothing. An accept that already landed is
 * still recorded, so the owner can see it and remove it.
 *
 * Matching is in memory: an invitation for a location whose title equals one
 * tenant's confirmed business name, where exactly one open tenant and exactly
 * one invitation share that name. Anything else is left for ops. The title is
 * never stored (INV-6); only Google's invitation id is.
 *
 * One record's unexpected error never stops the rest: the pass finishes, then
 * throws the first one, so the cron still reports it. If any name could not
 * be read, no new invitation is matched by title in that pass, since the
 * unread tenant may share it.
 */
export async function pollManagerInvitations(deps: PollDeps): Promise<PollResult> {
  if (!(deps.enabled ?? gbpAnyOn())) return { status: "disabled" };
  const allowed = (slug: string) => deps.enabled ?? gbpOn(slug);
  const adapters = lazyAdapters(deps.adapters);
  const now = () => deps.now?.() ?? new Date();
  const out = { status: "polled" as const, accepted: 0, declined: 0, unmatched: 0, failed: 0 };

  const open = (await deps.store.invites()).filter((i) => i.state === "invited" || i.state === "pending");
  const names = new Map<string, string>();
  const errors: unknown[] = [];
  let namesComplete = true;
  for (const i of open) {
    try {
      const name = await deps.businessNameOf(i.tenantSlug, i.locationPosition);
      if (name) names.set(i.id, normalizeBusinessName(name));
    } catch (e) {
      errors.push(e);
      namesComplete = false;
    }
  }
  const invitations = await adapters().manager.listPendingInvitations();
  const listed = new Set(invitations.map((i) => i.name));

  // An accept that landed earlier but whose check did not finish.
  for (const i of open.filter((o) => allowed(o.tenantSlug) && !o.removeRequestedAt && o.state === "pending" && o.googleInvitation && !listed.has(o.googleInvitation))) {
    const name = names.get(i.id);
    if (!name) continue;
    try {
      tally(out, await completeAcceptance(i, name, adapters, deps, now));
    } catch (e) {
      errors.push(e);
    }
  }

  for (const inv of invitations) {
    try {
      let target = open.find((o) => o.googleInvitation === inv.name);
      if (!target) {
        const title = namesComplete && inv.target === "location" && inv.locationTitle ? normalizeBusinessName(inv.locationTitle) : null;
        const sameTitle = title ? invitations.filter((x) => x.locationTitle && normalizeBusinessName(x.locationTitle) === title) : [];
        const candidates = title ? open.filter((o) => o.state === "invited" && !o.googleInvitation && names.get(o.id) === title) : [];
        if (sameTitle.length !== 1 || candidates.length !== 1) {
          out.unmatched++;
          safeLog(deps, { event: "gbp.manager.unmatched", invitation: inv.name });
          continue;
        }
        target = candidates[0]!;
      }

      // Another tenant's invitation still counts when names collide above, but is never acted on.
      if (!allowed(target.tenantSlug) || target.removeRequestedAt) continue;

      if (inv.role !== "MANAGER") {
        // INV-5: never Owner. Decline at Google so the stray invitation does not
        // sit there, and tell the owner to send one for Manager.
        try {
          await adapters().manager.declineInvitation(inv.name);
        } catch (e) {
          if (!(e instanceof GbpError)) throw e;
          await patch(deps, target, { lastFailure: "decline_failed", lastFailureAt: now(), lastFailureKind: e.kind }, now);
          out.failed++;
          continue;
        }
        await patch(deps, target, { state: "declined", googleInvitation: inv.name, declinedAt: now(), declineReason: "not_manager_role", lastFailure: null, lastFailureAt: null, lastFailureKind: null }, now);
        safeLog(deps, { event: "gbp.manager.declined", tenantSlug: target.tenantSlug, invitation: inv.name, reason: "not_manager_role" });
        out.declined++;
        continue;
      }

      if (!gbpPlanAllows(await deps.planOf(target.tenantSlug))) {
        safeLog(deps, { event: "gbp.manager.plan_held", tenantSlug: target.tenantSlug, invitation: inv.name });
        continue;
      }

      target = await patch(deps, target, { state: "pending", googleInvitation: inv.name }, now);
      try {
        await adapters().manager.acceptInvitation(inv.name);
      } catch (e) {
        if (!(e instanceof GbpError)) throw e;
        await patch(deps, target, { lastFailure: "accept_failed", lastFailureAt: now(), lastFailureKind: e.kind }, now);
        safeLog(deps, { event: "gbp.manager.accept_failed", tenantSlug: target.tenantSlug, invitation: inv.name, reason: e.kind });
        out.failed++;
        continue;
      }
      tally(out, await completeAcceptance(target, names.get(target.id)!, adapters, deps, now));
    } catch (e) {
      errors.push(e);
    }
  }
  if (errors.length > 0) throw errors[0];
  return out;
}

type Outcome = "accepted" | "declined" | "failed";

function tally(out: { accepted: number; declined: number; failed: number }, o: Outcome) {
  out[o]++;
}

async function patch(deps: BaseDeps, invite: ManagerInvite, p: ManagerInvitePatch, now: () => Date): Promise<ManagerInvite> {
  return deps.store.updateInvite(invite.id, { ...p, updatedAt: now() });
}

/**
 * After Google accepted: find the location by title among those our account
 * now manages and nothing holds yet (no live connection, no other accepted
 * invitation), check it with the manager
 * credential, and record the connection, with no token. A refused check
 * takes our account back off the profile.
 */
async function completeAcceptance(invite: ManagerInvite, name: string, adapters: () => ManagerAdapters, deps: PollDeps, now: () => Date): Promise<Outcome> {
  const fail = async (kind: GbpError["kind"]): Promise<Outcome> => {
    await patch(deps, invite, { lastFailure: "accept_failed", lastFailureAt: now(), lastFailureKind: kind }, now);
    safeLog(deps, { event: "gbp.manager.accept_failed", tenantSlug: invite.tenantSlug, invitation: invite.googleInvitation ?? undefined, reason: kind });
    return "failed";
  };
  // The connection was saved but the invitation was not marked accepted: finish that write. Its own
  // live connection would otherwise read as holding the location, and the invitation would never leave pending.
  const saved = (await deps.store.connections(invite.tenantSlug)).find((c) => c.inviteId === invite.id && !c.revokedAt);
  if (saved) {
    await patch(deps, invite, { state: "accepted", ref: saved.ref, acceptedAt: saved.grantedAt, lastFailure: null, lastFailureAt: null, lastFailureKind: null }, now);
    return "accepted";
  }
  const a = adapters();
  let titled;
  try {
    titled = (await a.manager.listManagedLocations()).filter((l) => normalizeBusinessName(l.title) === name);
  } catch (e) {
    if (e instanceof GbpError) return fail(e.kind);
    throw e;
  }
  // A removal Google has not confirmed leaves its invitation accepted with no live connection: still held.
  const accepted = (await deps.store.invites()).filter((i) => i.state === "accepted" && i.id !== invite.id);
  const free = [];
  const holders: string[] = [];
  for (const l of titled) {
    const holder = (await deps.store.liveConnectionForLocation(l.locationId))?.tenantSlug ?? accepted.find((i) => i.ref?.locationId === l.locationId)?.tenantSlug;
    if (holder === undefined) free.push(l);
    else holders.push(holder);
  }
  // All held by this tenant's own other location: Google has not listed the new one yet, so retry.
  if (titled.length > 0 && free.length === 0 && holders.some((h) => h !== invite.tenantSlug)) {
    // Another tenant holds it live under the same manager account. Never remove
    // ourselves here: that would take the other tenant's access away.
    await patch(deps, invite, { state: "declined", declinedAt: now(), declineReason: "location_taken", lastFailure: null, lastFailureAt: null, lastFailureKind: null }, now);
    safeLog(deps, { event: "gbp.manager.declined", tenantSlug: invite.tenantSlug, invitation: invite.googleInvitation ?? undefined, reason: "location_taken" });
    return "declined";
  }
  if (free.length !== 1) {
    await patch(deps, invite, { lastFailure: "location_unresolved", lastFailureAt: now(), lastFailureKind: null }, now);
    safeLog(deps, { event: "gbp.manager.unresolved", tenantSlug: invite.tenantSlug, invitation: invite.googleInvitation ?? undefined });
    return "failed";
  }
  const ref: GbpLocationRef = { accountId: a.manager.managerAccountId, locationId: free[0]!.locationId };
  let check: AccessCheck;
  try {
    check = await verifyManagerAccess(ref, a);
  } catch (e) {
    if (e instanceof GbpError) return fail(e.kind);
    throw e;
  }
  if (!check.ok) {
    let removeFailed: GbpError["kind"] | null = null;
    try {
      await a.manager.removeManager(ref.locationId);
    } catch (e) {
      if (!(e instanceof GbpError)) throw e;
      removeFailed = e.kind;
    }
    await patch(
      deps,
      invite,
      {
        state: "declined",
        declinedAt: now(),
        declineReason: check.reason,
        ...(removeFailed
          ? { ref, removeRequestedAt: now(), lastFailure: "remove_failed" as const, lastFailureAt: now(), lastFailureKind: removeFailed }
          : { lastFailure: null, lastFailureAt: null, lastFailureKind: null }),
      },
      now,
    );
    safeLog(deps, { event: "gbp.manager.declined", tenantSlug: invite.tenantSlug, invitation: invite.googleInvitation ?? undefined, reason: check.reason });
    return "declined";
  }
  const connection = await deps.store.saveConnection({ tenantSlug: invite.tenantSlug, ref, inviteId: invite.id, grantedAt: now() });
  await patch(deps, invite, { state: "accepted", ref, acceptedAt: connection.grantedAt, lastFailure: null, lastFailureAt: null, lastFailureKind: null }, now);
  return "accepted";
}

// --------------------------------------------------------- 3. disconnect

export type ManagerDisconnectResult =
  | { ok: true; state: ManagerInviteState; googleAnswered: boolean }
  | { ok: false; reason: "not_connected" };

const itemsOf = (items: DriftItemStore | null | undefined) => (items === undefined ? appDriftItemStoreOrNull() : items);

/** Grants that go with the last connected location. `posts` also covers Facebook and Instagram (post-copy.ts). */
const LAST_CONNECTION_GRANTS = ["reviews", "posts"] as const;

/**
 * Two locations disconnected at the same moment each read the other as still
 * connected, so neither revokes above. Each has written its own removal by
 * now, so whichever reads last finds none left.
 */
async function revokeIfNoneLeft(tenantSlug: string, deps: DisconnectDeps, now: () => Date, lastGrants: readonly (typeof LAST_CONNECTION_GRANTS)[number][]): Promise<void> {
  if ((await deps.store.connections(tenantSlug)).some((c) => !c.revokedAt)) return;
  const invited = latestPerLocation(await deps.store.tenantInvites(tenantSlug)).some((i) => OPEN_INVITE_STATES.includes(i.state) && !i.removeRequestedAt);
  await deps.store.revokeGrants(tenantSlug, invited ? lastGrants : [...GBP_CONNECT_CLASSES, ...lastGrants], now());
}

/**
 * Takes CustomerReady off the owner's profile (INV-5): one location's when
 * `locationPosition` is named, every location's otherwise (cancellation). Not
 * behind the flag: an owner can always take access back. Our side goes first
 * (the connections revoked, cached Content dropped, and the grants revoked
 * once no location is left), so a Google outage never leaves us able to act.
 * The reply and posting grants (`reviews`, `posts`, each turned on separately) go
 * once no location stays connected, even with an invitation still open, so a
 * reconnect never revives them. `posts` is shared with Facebook and Instagram,
 * so it goes only when a Google connection is removed, not with an invitation
 * that was never accepted (#674). Then, for an accepted relationship, our
 * manager account is removed from the location; for an invitation matched but
 * not accepted, it is declined; for one we never saw at Google, nothing is
 * called. A pending invitation with a saved connection was accepted, so we are
 * removed. A failed removal stays `accepted` with `remove_failed` and the
 * request time, for `retryManagerRemovals` and /ops. A decline Google refuses
 * (the accept may already have landed) leaves the invitation `pending` with
 * the request time: nothing says removed until the retry settles it.
 */
export async function disconnectManager(tenantSlug: string, deps: DisconnectDeps, locationPosition?: number): Promise<ManagerDisconnectResult> {
  const now = () => deps.now?.() ?? new Date();
  const all = await deps.store.tenantInvites(tenantSlug);
  const named = (i: ManagerInvite) => locationPosition === undefined || i.locationPosition === locationPosition;
  const latest = latestPerLocation(all);
  const targets = latest.filter(named);
  const open = targets.filter((i) => OPEN_INVITE_STATES.includes(i.state));
  const connections = await deps.store.connections(tenantSlug);
  const connected = connections.filter((c) => !c.revokedAt);
  const ids = new Set(all.filter(named).map((i) => i.id));
  const live = locationPosition === undefined ? connected : connected.filter((c) => ids.has(c.inviteId));
  if (open.length === 0 && live.length === 0) return { ok: false, reason: "not_connected" };

  // Read before the revoke: with replies already off, this disconnect is not what stopped us checking.
  const tellOwner = Boolean(deps.byOwner) && live.length > 0 && (await deps.store.activeGrant(tenantSlug, "reviews").then(Boolean, () => false));
  // Issue #69: one short look for a reply whose answer was lost, asked before
  // anything is revoked. It never throws and never holds the revoke back.
  let finishRead = async () => {};
  try {
    const { beginLastRead } = await import("@/app/_lib/review-replies/last-read");
    finishRead = await beginLastRead(tenantSlug, { gbpStore: deps.store, ...deps.lastRead });
  } catch {
    console.error(JSON.stringify({ event: "review_reply.last_read_failed", tenant: tenantSlug }));
  }
  const stillConnected = connected.some((c) => !live.includes(c));
  const staying = latest.some((i) => !named(i) && OPEN_INVITE_STATES.includes(i.state) && !i.removeRequestedAt) || stillConnected;
  if (!staying) await deps.store.revokeGrants(tenantSlug, GBP_CONNECT_CLASSES, now());
  const lastGrants = live.length > 0 ? LAST_CONNECTION_GRANTS : (["reviews"] as const);
  if (!stillConnected) await deps.store.revokeGrants(tenantSlug, lastGrants, now());
  for (const c of live) await deps.store.revokeConnection(c.id, now());
  // Published pages are cached at the edge and may show this profile's reviews. A failed purge is logged and never undoes the disconnect.
  await purgeTenantCache(tenantSlug, deps.purgeTag);
  // Drift items go with the location (INV-6). A failure is thrown at the end, after
  // every removal is on record and asked of Google; the nightly purge still applies.
  let itemsFailed: { error: unknown } | null = null;
  try {
    const items = itemsOf(deps.items);
    if (locationPosition === undefined) await forgetDriftItems(items, tenantSlug);
    else for (const c of live) await forgetDriftItems(items, tenantSlug, c.ref.locationId);
  } catch (error) {
    itemsFailed = { error };
  }
  /** After the last read. Never throws. */
  const queueNotice = async () => {
    if (!tellOwner) return;
    try {
      const { queueUnconfirmed } = await import("@/app/_lib/review-replies/unconfirmed");
      const gone = new Set(live.map((c) => c.ref.locationId));
      await queueUnconfirmed(tenantSlug, {
        replies: deps.lastRead?.replies ?? deps.lastRead?.deps?.replies,
        outbox: deps.outbox,
        connectionIds: new Set(connections.filter((c) => gone.has(c.ref.locationId)).map((c) => c.id)),
        now: now(),
      });
    } catch {
      console.warn(`[notices] reply_unconfirmed not queued for ${tenantSlug}`);
    }
  };
  if (open.length === 0) {
    await revokeIfNoneLeft(tenantSlug, deps, now, lastGrants);
    await finishRead();
    await queueNotice();
    if (itemsFailed) throw itemsFailed.error;
    return { ok: true, state: targets[0]?.state ?? "removed", googleAnswered: true };
  }

  // Every removal is on record before the first call to Google, so the retry finds them all.
  const requested: ManagerInvite[] = [];
  for (const i of open) {
    const removeRequestedAt = i.removeRequestedAt ?? now();
    // A saved connection means the accept landed, though the write marking it did not.
    const saved = i.state === "pending" ? connections.find((c) => c.inviteId === i.id) : undefined;
    if (saved) requested.push(await patch(deps, i, { state: "accepted", ref: saved.ref, acceptedAt: saved.grantedAt, removeRequestedAt }, now));
    else if ((i.state === "accepted" && i.ref) || (i.state === "pending" && i.googleInvitation)) requested.push(await patch(deps, i, { removeRequestedAt }, now));
    else requested.push(i);
  }
  // Only now waited on: a stop from here on still finds the removal on record.
  await finishRead();
  await queueNotice();

  const adapters = lazyAdapters(deps.adapters);
  let state: ManagerInviteState = "removed";
  let googleAnswered = true;
  for (const invite of requested) {
    if (invite.state === "accepted" && invite.ref) {
      if (!(await removeAtGoogle(invite, invite.ref.locationId, adapters, deps, now))) {
        state = "accepted";
        googleAnswered = false;
      }
      continue;
    }
    if (invite.state === "pending" && invite.googleInvitation) {
      try {
        await adapters().manager.declineInvitation(invite.googleInvitation);
      } catch (e) {
        if (!(e instanceof GbpError)) throw e;
        // Not listed can mean the accept landed, so it never counts as removed here.
        await declineUnsettled(invite, e.kind, deps, now);
        state = "pending";
        googleAnswered = false;
        continue;
      }
    }
    await patch(deps, invite, { state: "removed", removeRequestedAt: invite.removeRequestedAt ?? now(), removedAt: now() }, now);
  }
  await revokeIfNoneLeft(tenantSlug, deps, now, lastGrants);
  if (itemsFailed) throw itemsFailed.error;
  return { ok: true, state, googleAnswered };
}

async function removeAtGoogle(invite: ManagerInvite, locationId: string, adapters: () => ManagerAdapters, deps: DisconnectDeps, now: () => Date): Promise<boolean> {
  try {
    await adapters().manager.removeManager(locationId);
  } catch (e) {
    if (!(e instanceof GbpError)) throw e;
    await patch(deps, invite, { lastFailure: "remove_failed", lastFailureAt: now(), lastFailureKind: e.kind }, now);
    safeLog(deps, { event: "gbp.manager.remove_failed", tenantSlug: invite.tenantSlug, reason: e.kind });
    return false;
  }
  await patch(deps, invite, { state: invite.state === "accepted" ? "removed" : invite.state, removedAt: now(), lastFailure: null, lastFailureAt: null, lastFailureKind: null }, now);
  return true;
}

async function declineUnsettled(invite: ManagerInvite, kind: GbpError["kind"], deps: DisconnectDeps, now: () => Date): Promise<void> {
  await patch(deps, invite, { lastFailure: "decline_failed", lastFailureAt: now(), lastFailureKind: kind }, now);
  safeLog(deps, { event: "gbp.manager.unresolved", tenantSlug: invite.tenantSlug, invitation: invite.googleInvitation ?? undefined });
}

/** How long Google is given to list a location our account has just started managing. */
const LISTING_DELAY_MS = 24 * 60 * 60 * 1000;

/**
 * A removal asked for while the invitation was still pending. It is settled by
 * declining the invitation, or, once Google no longer lists it, by every
 * location our account manages being accounted for by a live connection or an
 * accepted invitation: then none of them is this one. Otherwise it stays
 * outstanding and ops hears of it at 5 business days.
 */
async function settlePendingRemoval(invite: ManagerInvite, name: string, adapters: () => ManagerAdapters, deps: DisconnectDeps, now: () => Date): Promise<boolean> {
  try {
    const { manager } = adapters();
    if ((await manager.listPendingInvitations()).some((i) => i.name === name)) {
      await manager.declineInvitation(name);
    } else {
      if (now().getTime() - invite.removeRequestedAt!.getTime() < LISTING_DELAY_MS) return false;
      const accepted = (await deps.store.invites()).filter((i) => i.state === "accepted");
      for (const l of await manager.listManagedLocations()) {
        if (!accepted.some((i) => i.ref?.locationId === l.locationId) && !(await deps.store.liveConnectionForLocation(l.locationId))) return false;
      }
    }
  } catch (e) {
    if (!(e instanceof GbpError)) throw e;
    await declineUnsettled(invite, e.kind, deps, now);
    return false;
  }
  await patch(deps, invite, { state: "removed", removedAt: now(), lastFailure: null, lastFailureAt: null, lastFailureKind: null }, now);
  return true;
}

/** Retries every removal Google has not confirmed. Not behind the flag (INV-5). Run daily by `/api/cron/gbp-manager`, which alerts ops at 5 business days. */
export async function retryManagerRemovals(deps: DisconnectDeps): Promise<{ removed: number; failed: number }> {
  const now = () => deps.now?.() ?? new Date();
  const adapters = lazyAdapters(deps.adapters);
  const out = { removed: 0, failed: 0 };
  for (const i of await deps.store.invites()) {
    if (!i.removeRequestedAt || i.removedAt) continue;
    if (i.state === "pending" && i.googleInvitation) {
      if (await settlePendingRemoval(i, i.googleInvitation, adapters, deps, now)) out.removed++;
      else out.failed++;
      continue;
    }
    if (!i.ref) continue;
    if (i.state !== "accepted" && !(i.state === "declined" && i.lastFailure === "remove_failed")) continue;
    if (await removeAtGoogle(i, i.ref.locationId, adapters, deps, now)) out.removed++;
    else out.failed++;
  }
  return out;
}

/**
 * INV-5: offboarding returns exclusive control within seven business days of
 * the request. Weekends are skipped; public holidays are not, so the date
 * shown is never later than the real deadline.
 */
export function removalDueBy(requestedAt: Date): Date {
  const d = new Date(Date.UTC(requestedAt.getUTCFullYear(), requestedAt.getUTCMonth(), requestedAt.getUTCDate()));
  let left = 7;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) left--;
  }
  return d;
}

// ------------------------------------------------------------- the reads

/**
 * Whether CustomerReady holds accepted manager access to any of this tenant's
 * locations: the flag is on, that location's newest invitation is accepted, no
 * removal was asked for, and its connection is live. False for every tenant
 * while the flag is off.
 */
export async function managerAccessOf(tenantSlug: string, deps: { enabled?: boolean; store: GbpStore | null }): Promise<boolean> {
  if (!(deps.enabled ?? gbpOn(tenantSlug)) || !deps.store) return false;
  const accepted = latestPerLocation(await deps.store.tenantInvites(tenantSlug)).filter((i) => i.state === "accepted" && !i.removeRequestedAt);
  if (accepted.length === 0) return false;
  return (await deps.store.connections(tenantSlug)).some((c) => !c.revokedAt && accepted.some((i) => i.id === c.inviteId));
}

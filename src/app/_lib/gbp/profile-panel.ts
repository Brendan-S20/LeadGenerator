import { createHash } from "node:crypto";
import type { ProfileChange, ProfileSyncPlan } from "@/lib/providers/gbp";
import type { GbpProvider } from "@/lib/providers/types";
import type { WrittenProfile } from "./change-notice-send";
import type { DriftInputs } from "./drift";
import { gbpPlanAllows, type GbpPlanOf } from "./plan";
import type { GbpConnection, GbpStore } from "./store";
import { previewProfileSync, syncProfile, type ProfileSyncResult } from "./sync";
import { gbpOn } from "@/app/_lib/test-site/switch";
import { openRecordFlags, ownSend } from "./unconfirmed";
import type { ProfileWriteAttemptStore } from "./write-attempts";

/**
 * The /account profile panel (issue #64, slice 64-A), on the merged engine
 * (#599): the owner reads the plan, then approves that exact plan by its id.
 *
 * The five lines below are Brendan's, approved as written on Dec 12, 2026
 * (https://github.com/Brendan-S20/LeadGenerator/issues/64#issuecomment-7655427096).
 * Field labels come from `PROFILE_FIELD_LABEL` ("Phone number", "Hours",
 * "Website"). No other owner-facing line belongs to this panel: a state with
 * no approved line (refused, unread, error, written) shows nothing.
 *
 * While `GBP_ENABLED` is false the view is hidden and reads nothing, and the
 * approve path refuses before it reads anything (the engine checks again).
 * The website link is planned from `inputs.publishedSiteUrl`, which `driftInputsOf` fills from
 * `profileWebsiteLink`, the one resolver the drift check shares: the verified custom domain, else the published
 * CustomerReady address, else no link. Its label is the existing "Website".
 */

export const PROFILE_SYNC_HEADING = "Proposed changes to your Google profile";
export const PROFILE_SYNC_LEAD = "We compared your Google Business Profile with the facts you confirmed. Nothing changes on Google until you approve.";
export const PROFILE_SYNC_BUTTON = "Approve and update my Google profile";
export const PROFILE_SYNC_MOVED = "Your facts or your profile changed since you looked. Here is the updated list.";
export const PROFILE_SYNC_MATCHES = "Your Google profile already matches the facts you confirmed.";

/** A plan id as `planIdOf` makes it: sha256 hex. Anything else is refused before any read. */
export const PLAN_ID = /^[0-9a-f]{64}$/;

/**
 * Puts what Google showed into the plan id, so a change there between the view
 * and the click is a different plan, whether or not we ever wrote that field.
 * Unkeyed: the hash is never stored, and the view carries only the plan id.
 */
const seenOnGoogle = (payload: string) => createHash("sha256").update(payload).digest("hex");

export type OwnerProfileSyncView =
  | { readonly kind: "hidden" }
  | { readonly kind: "matches" }
  | { readonly kind: "preview"; readonly planId: string; readonly connectionId: string; readonly changes: readonly ProfileChange[]; readonly moved: boolean; readonly checking?: true; readonly unconfirmed?: true };

/**
 * Line 5 claims the profile matches. True only when phone or hours was
 * actually compared and found equal, and nothing confirmed was left
 * uncompared: a skip for a Google-side change, a pending Google update, a
 * value we cannot write, or confirmed services or service area (never
 * compared in this slice) means we cannot say it matches, so the panel hides.
 * A website skipped as `not_published` (no link to send) is ignored: it is not
 * a fact the owner confirmed.
 */
export function profileMatches(skipped: ProfileSyncPlan["skipped"], confirmed: ReadonlySet<string>): boolean {
  if (confirmed.has("services") || confirmed.has("serviceArea")) return false;
  let compared = false;
  for (const { field, reason } of skipped) {
    if (field === "websiteUri" && reason === "not_published") continue;
    if (field === "services" || field === "serviceArea") continue;
    if (reason === "unchanged") compared = true;
    else if (reason !== "not_confirmed" && reason !== "no_value") return false;
  }
  return compared;
}

export interface ProfilePanelDeps {
  readonly enabled?: boolean;
  readonly store: GbpStore | null;
  /** Tests only. Otherwise the app's record of open writes. */
  readonly attempts?: ProfileWriteAttemptStore;
  readonly now?: () => Date;
  /** Built only once the flag is on and a connection exists. */
  readonly gbp: () => GbpProvider;
  /** The signed-in tenant's plan. Foundation is refused before any Google call. */
  readonly planOf: GbpPlanOf;
  /** Confirmed facts for the live site, or null (see `driftInputsOf`). */
  readonly inputsOf: (slug: string) => Promise<DriftInputs | null>;
  /** The owner notice for a write that happened (`sendChangeNotice`, which never throws). */
  readonly notify: (written: WrittenProfile) => Promise<unknown>;
  /** Tests only. Passed to `syncProfile`, which otherwise asks the real gate. */
  readonly noticeReady?: () => Promise<boolean>;
}

/** Location 1's live connection for this tenant, or null. Location 2 is not in this slice. */
async function locationOneConnection(slug: string, store: GbpStore): Promise<GbpConnection | null> {
  const invite = await store.latestInvite(slug, 1);
  if (!invite || invite.state !== "accepted" || !invite.ref) return null;
  const live = (await store.connections(slug)).filter((c) => !c.revokedAt && c.inviteId === invite.id);
  return live[0] ?? null;
}

async function argsFor(slug: string, deps: ProfilePanelDeps, on: boolean) {
  if (!on || !deps.store || !gbpPlanAllows(await deps.planOf(slug))) return null;
  const connection = await locationOneConnection(slug, deps.store);
  if (!connection) return null;
  const inputs = await deps.inputsOf(slug);
  if (!inputs) return null;
  // `inputsOf` reads the link fresh on every view and approve, through the resolver drift shares: a link that moved gives a different plan id.
  return { connection, facts: inputs.facts, confirmed: inputs.confirmed, publishedSiteUrl: inputs.publishedSiteUrl, store: deps.store };
}

/**
 * What /account shows. `moved` is true when the owner just approved a plan that
 * is no longer current, `lostAnswer` when they are back from an approval that
 * got no answer.
 */
export async function ownerProfileSyncView(slug: string, deps: ProfilePanelDeps, moved = false, lostAnswer = false): Promise<OwnerProfileSyncView> {
  const on = deps.enabled ?? gbpOn(slug);
  const a = await argsFor(slug, deps, on);
  if (!a) return { kind: "hidden" };
  const p = await previewProfileSync({ connection: a.connection, facts: a.facts, confirmed: a.confirmed, publishedSiteUrl: a.publishedSiteUrl, fingerprint: seenOnGoogle }, {
    enabled: on,
    store: a.store,
    gbp: deps.gbp(),
  });
  if (p.status === "nothing_to_write") return profileMatches(p.plan.skipped, a.confirmed) ? { kind: "matches" } : { kind: "hidden" };
  if (p.status !== "preview") return { kind: "hidden" };
  const record = await openRecordFlags({ store: a.store, attempts: deps.attempts }, slug, a.connection.ref.locationId, { lostAnswer, now: deps.now });
  return { kind: "preview", planId: p.planId, connectionId: a.connection.id, changes: p.plan.changes.map(({ seen: _seen, ...change }) => change), moved, ...record };
}

export type ApproveOutcome = ProfileSyncResult["status"] | "unavailable" | "lost_answer";

/**
 * The owner's approve click. The connection and the facts are the signed-in
 * tenant's, read here on the server; the form carries only the plan id and
 * the connection id it was shown for. A different live connection is a moved
 * plan, and `syncProfile` writes only when a fresh plan still has that exact id.
 */
export async function approveOwnerProfileSync(slug: string, planId: string, connectionId: string, deps: ProfilePanelDeps): Promise<ApproveOutcome> {
  const on = deps.enabled ?? gbpOn(slug);
  if (!on || !PLAN_ID.test(planId)) return "unavailable";
  const a = await argsFor(slug, deps, on);
  if (!a) return "unavailable";
  // The plan id covers the patch and what Google showed; the approval also names the profile the owner saw. Another one is a moved plan.
  if (a.connection.id !== connectionId) return "plan_changed";
  const send = ownSend({ store: a.store, attempts: deps.attempts });
  let r: ProfileSyncResult;
  try {
    r = await syncProfile({ connection: a.connection, facts: a.facts, confirmed: a.confirmed, publishedSiteUrl: a.publishedSiteUrl, fingerprint: seenOnGoogle, approvedPlanId: planId }, {
      enabled: on,
      store: a.store,
      attempts: send.attempts,
      gbp: deps.gbp(),
      noticeReady: deps.noticeReady,
    });
  } catch (error) {
    if (await send.lostAnswer(slug)) return "lost_answer";
    throw error;
  }
  if (r.status === "written") await deps.notify({ slug, actionId: r.actionId, changes: r.changes });
  return r.status;
}

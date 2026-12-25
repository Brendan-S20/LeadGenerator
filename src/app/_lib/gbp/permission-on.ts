import { createHash } from "node:crypto";
import { z } from "zod";
import { noticeApproved } from "@/app/_lib/owner-notices/gate";
import { loadSubscription } from "@/app/_lib/billing/store";
import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { loadProspectVertical } from "@/app/_lib/sites/store";
import { gbpOn } from "@/app/_lib/test-site/switch";
import { pgHelpersOf } from "@/lib/providers/db/postgres";
import type { PgHelpers } from "@/lib/providers/db/photos-postgres";
import { DbError } from "@/lib/providers/db/errors";
import { CONSENT_COPY_STATUS, GBP_CONNECT_CLASSES, GBP_CONSENT_WORDING, type GbpConnectClass } from "./consent";
import { siteReviewsRefused } from "./health";
import { isConnectClass } from "./permission-off";
import { gbpPlanAllows, type GbpPlanOf } from "./plan";
import { latestPerLocation, type ConsentGrant, type GbpStore } from "./store";
import { CONSENT_GRANTS_TABLE } from "./store-postgres";

/**
 * Turns one of the two connect permissions back on (issue #64) without
 * reconnecting. This is a NEW consent: the owner ticks the approved words
 * again and a fresh grant row is written with them, with the same actor and
 * audit fields the connect flow records (`manager.ts`). A revoked grant is
 * never revived.
 *
 * It asks what connecting asks: the flag, the plan (`gbpPlanAllows`) and
 * approved consent words. It also needs a live connection. It never calls
 * Google; later syncs read the new grant under their own rules.
 *
 * `site_reviews` is neither offered nor accepted for a health practice, or
 * when the business type cannot be read. `profile_info` is not affected.
 *
 * `profile_info` is also neither offered nor accepted while the change email
 * its words promise is unapproved (INV-2).
 *
 * `enabled` and `allowDraftCopy` are for tests only; `allowDraftCopy` skips the
 * wording and email refusals.
 */

export type NewGrant = Omit<ConsentGrant, "id" | "revokedAt">;

/** Writes one grant for this turn-on. A second call for the same turn-on writes nothing. */
export type RecordGrantOnce = (row: NewGrant) => Promise<void>;

export interface PermissionOnDeps {
  readonly enabled?: boolean;
  readonly allowDraftCopy?: boolean;
  readonly store: GbpStore | null;
  readonly planOf: GbpPlanOf;
  /** The tenant's industry pack id. */
  readonly packOf: (slug: string) => Promise<string | null>;
  readonly record: RecordGrantOnce | null;
  readonly now?: () => Date;
}

export type PermissionOnOutcome = "on" | "disabled" | "plan" | "copy_not_approved" | "health" | "unticked" | "not_connected" | "unavailable";

const copyApproved = (allowDraftCopy?: boolean) => CONSENT_COPY_STATUS === ("approved" as string) || allowDraftCopy === true;

/** `profile_info` promises a change email, so it waits for that email's approval. */
const noticeAllows = (permission: GbpConnectClass, allowDraftCopy?: boolean) => permission !== "profile_info" || allowDraftCopy === true || noticeApproved("gbp_change");

/** An accepted invitation with no removal asked for, and its connection live. */
async function liveConnection(slug: string, store: GbpStore): Promise<boolean> {
  const accepted = latestPerLocation(await store.tenantInvites(slug)).filter((i) => i.state === "accepted" && !i.removeRequestedAt);
  if (accepted.length === 0) return false;
  return (await store.connections(slug)).some((c) => !c.revokedAt && accepted.some((i) => i.id === c.inviteId));
}

/** False for a health practice, and when the business type cannot be read. */
async function reviewsAllowed(slug: string, packOf: PermissionOnDeps["packOf"]): Promise<boolean> {
  return !(await siteReviewsRefused(slug, packOf).catch(() => true));
}

export interface PermissionOnView {
  /** Permissions that are on now. */
  readonly on: readonly GbpConnectClass[];
  /** Permissions that are off and can be turned on, with the words to agree to. */
  readonly off: ReadonlyArray<{ readonly permission: GbpConnectClass; readonly words: string }>;
}

/** What /account offers to turn on. Null when nothing may be offered. Store reads only. */
export async function permissionOnView(slug: string, deps: Omit<PermissionOnDeps, "record" | "now">): Promise<PermissionOnView | null> {
  if (!(deps.enabled ?? gbpOn(slug)) || !deps.store || !copyApproved(deps.allowDraftCopy)) return null;
  if (!(await liveConnection(slug, deps.store)) || !gbpPlanAllows(await deps.planOf(slug))) return null;
  const off: Array<PermissionOnView["off"][number]> = [];
  const on: GbpConnectClass[] = [];
  for (const permission of GBP_CONNECT_CLASSES) {
    if (await deps.store.activeGrant(slug, permission)) on.push(permission);
    else if (noticeAllows(permission, deps.allowDraftCopy) && (permission !== "site_reviews" || (await reviewsAllowed(slug, deps.packOf)))) off.push({ permission, words: GBP_CONSENT_WORDING[permission] });
  }
  return { on, off };
}

/** `args.slug` and `args.grantedBy` come from the signed-in session. `permission` is untrusted form input. */
export async function turnOnPermission(args: { slug: string; grantedBy: string; permission: string; agreed: boolean }, deps: PermissionOnDeps): Promise<PermissionOnOutcome> {
  const { slug, permission } = args;
  if (!(deps.enabled ?? gbpOn(slug))) return "disabled";
  if (!isConnectClass(permission) || !deps.store || !deps.record) return "unavailable";
  if (!args.agreed) return "unticked";
  if (!copyApproved(deps.allowDraftCopy) || !noticeAllows(permission, deps.allowDraftCopy)) return "copy_not_approved";
  if (!gbpPlanAllows(await deps.planOf(slug))) return "plan";
  if (permission === "site_reviews" && !(await reviewsAllowed(slug, deps.packOf))) return "health";
  if (!(await liveConnection(slug, deps.store))) return "not_connected";
  if (await deps.store.activeGrant(slug, permission)) return "on";
  const now = deps.now?.() ?? new Date();
  await deps.record({ tenantSlug: slug, class: permission, grantedBy: args.grantedBy, grantedAt: now, method: "portal_toggle", evidence: GBP_CONSENT_WORDING[permission] });
  // A disconnect that landed while we were writing must not leave a live grant behind.
  if (!(await liveConnection(slug, deps.store))) {
    await deps.store.revokeGrants(slug, [permission], deps.now?.() ?? new Date());
    return "not_connected";
  }
  return (await deps.store.activeGrant(slug, permission)) ? "on" : "unavailable";
}

const LatestGrant = z.object({ id: z.string(), revoked_at: z.string().nullable() });

/** A UUID fixed by the tenant, the permission and the grant this one follows. */
function turnOnGrantId(tenantId: string, permission: string, previous: string | null): string {
  const h = createHash("sha256").update(`permission-on|${tenantId}|${permission}|${previous ?? "none"}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * The postgres writer. `consent_grants` has no unique index on a live grant, so
 * two submits at once could both insert. The row's id comes from the grant it
 * follows: both submits make the same id and the primary key keeps one.
 */
export function postgresGrantOnce(helpers: PgHelpers): RecordGrantOnce {
  const { client, run, exec, one, tenantIdFor } = helpers;
  return (row) =>
    run("gbp.grantOnce", async () => {
      const op = "gbp.grantOnce";
      const tenantId = await tenantIdFor(op, row.tenantSlug);
      const latest = await one(
        op,
        LatestGrant,
        client.from(CONSENT_GRANTS_TABLE).select("id, revoked_at").eq("tenant_id", tenantId).eq("class", row.class).eq("method", "portal_toggle").order("granted_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle(),
      );
      if (latest && latest.revoked_at === null) return;
      try {
        await exec(
          op,
          client.from(CONSENT_GRANTS_TABLE).insert({ id: turnOnGrantId(tenantId, row.class, latest?.id ?? null), tenant_id: tenantId, class: row.class, granted_by: row.grantedBy, granted_at: row.grantedAt.toISOString(), method: row.method, evidence: row.evidence }),
        );
      } catch (error) {
        if (!(error instanceof DbError && error.kind === "conflict")) throw error;
      }
    });
}

/** Production deps: the store as given, the plan, the business type and the writer. */
export function appPermissionOnDeps(store: GbpStore | null): Pick<PermissionOnDeps, "store" | "planOf" | "packOf" | "record"> {
  let record: RecordGrantOnce | null = null;
  try {
    const helpers = selectDataBackend() === "postgres" ? pgHelpersOf(storeDb()) : null;
    record = helpers ? postgresGrantOnce(helpers) : null;
  } catch {
    record = null;
  }
  return { store, record, planOf: (slug) => loadSubscription(slug), packOf: (slug) => loadProspectVertical(slug) };
}

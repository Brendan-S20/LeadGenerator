import { PROFILE_FIELD_LABEL, type ProfileChange } from "@/lib/providers/gbp";
import { GBP_CONNECT_CLASSES, type GbpConnectClass } from "./consent";
import type { DriftItemStore } from "./drift";
import { siteReviewsRefused } from "./health";
import { gbpPlanAllows, type GbpPlanOf } from "./plan";
import { lastWrittenValues, type GbpStore } from "./store";
import { gbpOn } from "@/app/_lib/test-site/switch";
import { openRecordFlags } from "./unconfirmed";
import type { ProfileWriteAttemptStore } from "./write-attempts";

/**
 * What /account shows for the change questions and the off switches (issue
 * #64). Store reads only; it never calls Google. `slug` is the signed-in
 * session's tenant and the only tenant read. A change carries our value only:
 * a drift item never holds Google's (INV-6).
 */

export interface OpenQuestion {
  readonly id: string;
  /** `business_locations.position` of the location the question is about. */
  readonly location: number;
  readonly changes: ReadonlyArray<
    Pick<ProfileChange, "field" | "label" | "after" | "restores"> & {
      /** Changed on Google, and approving writes the very value we had written there. */
      readonly putsBack?: true;
    }
  >;
  /** A write to this location is open: no approve button. */
  readonly checking?: true;
  /** That write is over and unconfirmed: the approved message. */
  readonly unconfirmed?: true;
}

export interface OwnerControlsView {
  /** Permissions that are on now, with the words the owner agreed to. */
  readonly on: ReadonlyArray<{ readonly permission: GbpConnectClass; readonly words: string }>;
  /** Live permissions that are not listed as on, so only their off switch is drawn: website reviews that are not shown. */
  readonly offOnly: readonly GbpConnectClass[];
  /** Empty while profile changes are off. */
  readonly questions: readonly OpenQuestion[];
  /** False when the plan no longer allows a write; the owner can still dismiss. */
  readonly canApprove: boolean;
  /** True only when the item asked about is this tenant's and was approved or dismissed. */
  readonly answered: boolean;
}

export interface OwnerControlsDeps {
  readonly enabled?: boolean;
  readonly store: GbpStore | null;
  /** Null when there is no item store. Built only once profile changes are on. */
  readonly items: () => DriftItemStore | null;
  readonly planOf: GbpPlanOf;
  readonly packOf?: (slug: string) => Promise<string | null>;
  /** Tests only. Otherwise the app's record of open writes. */
  readonly attempts?: ProfileWriteAttemptStore;
  readonly now?: () => Date;
}

async function openQuestions(slug: string, deps: OwnerControlsDeps & { readonly store: GbpStore }, items: DriftItemStore, lostItemId?: string): Promise<OpenQuestion[]> {
  const { store } = deps;
  const invites = await store.tenantInvites(slug);
  const out: OpenQuestion[] = [];
  for (const connection of await store.connections(slug)) {
    if (connection.revokedAt) continue;
    const item = await items.openFor(slug, connection.ref.locationId);
    if (!item) continue;
    // `restores` also covers a fact confirmed again since our write; approving that one puts nothing back.
    // An unreadable log marks nothing and keeps the question.
    const written = item.changes.some((c) => c.restores) ? await lastWrittenValues(store, slug, connection.ref.locationId).catch(() => null) : null;
    const record = await openRecordFlags({ store, attempts: deps.attempts }, slug, connection.ref.locationId, { lostAnswer: item.id === lostItemId, now: deps.now });
    out.push({
      ...record,
      id: item.id,
      location: invites.find((i) => i.id === connection.inviteId)?.locationPosition ?? 1,
      changes: item.changes.map((c) => ({ field: c.field, label: PROFILE_FIELD_LABEL[c.field], after: c.after, ...(c.restores ? { restores: c.restores } : {}), ...(c.restores && written?.[c.field] === c.after ? { putsBack: true as const } : {}) })),
    });
  }
  return out.sort((a, b) => a.location - b.location);
}

async function wasAnswered(slug: string, store: GbpStore, items: DriftItemStore, itemId: string): Promise<boolean> {
  for (const connection of await store.connections(slug)) {
    const rows = await items.history(slug, connection.ref.locationId);
    if (rows.some((r) => r.id === itemId && (r.state === "approved" || r.state === "dismissed"))) return true;
  }
  return false;
}

/**
 * With Google off for this tenant, only what is on is read, so it can still be
 * turned off; null for an owner who never connected. `answeredItemId` is the
 * question the address says was just answered.
 */
export async function ownerControlsView(slug: string, deps: OwnerControlsDeps, answeredItemId?: string, lostItemId?: string): Promise<OwnerControlsView | null> {
  const enabled = deps.enabled ?? gbpOn(slug);
  if (!deps.store) return null;
  const on: Array<OwnerControlsView["on"][number]> = [];
  const offOnly: GbpConnectClass[] = [];
  for (const permission of GBP_CONNECT_CLASSES) {
    const grant = await deps.store.activeGrant(slug, permission);
    if (!grant) continue;
    // An unreadable business type is not taken as "not health".
    if (permission === "site_reviews" && (await siteReviewsRefused(slug, deps.packOf).catch(() => true))) offOnly.push(permission);
    else on.push({ permission, words: grant.evidence });
  }
  // Off, nothing on: an owner who connected once still gets the result of turning the last one off.
  if (!enabled && on.length + offOnly.length === 0 && (await deps.store.tenantInvites(slug)).length === 0) return null;
  let questions: OpenQuestion[] = [];
  let canApprove = false;
  let answered = false;
  if (enabled && on.some((p) => p.permission === "profile_info")) {
    const items = deps.items();
    // A failed read of the questions never hides the off switches.
    if (items) {
      questions = await openQuestions(slug, { ...deps, store: deps.store }, items, lostItemId).catch(() => []);
      if (answeredItemId) answered = await wasAnswered(slug, deps.store, items, answeredItemId).catch(() => false);
    }
    if (questions.length > 0) {
      const plan = await deps.planOf(slug).catch(() => null);
      canApprove = plan !== null && gbpPlanAllows(plan);
    }
  }
  return { on, offOnly, questions, canApprove, answered };
}

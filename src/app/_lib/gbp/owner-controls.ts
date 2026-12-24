import { PROFILE_FIELD_LABEL, type ProfileChange } from "@/lib/providers/gbp";
import { GBP_CONNECT_CLASSES, type GbpConnectClass } from "./consent";
import type { DriftItemStore } from "./drift";
import { gbpPlanAllows, type GbpPlanOf } from "./plan";
import type { GbpStore } from "./store";
import { gbpOn } from "@/app/_lib/test-site/switch";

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
  readonly changes: ReadonlyArray<Pick<ProfileChange, "field" | "label" | "after" | "restores">>;
}

export interface OwnerControlsView {
  /** Permissions that are on now, with the words the owner agreed to. */
  readonly on: ReadonlyArray<{ readonly permission: GbpConnectClass; readonly words: string }>;
  /** Empty while profile changes are off. */
  readonly questions: readonly OpenQuestion[];
  /** False when the plan no longer allows a write; the owner can still dismiss. */
  readonly canApprove: boolean;
}

export interface OwnerControlsDeps {
  readonly enabled?: boolean;
  readonly store: GbpStore | null;
  /** Null when there is no item store. Built only once profile changes are on. */
  readonly items: () => DriftItemStore | null;
  readonly planOf: GbpPlanOf;
}

async function openQuestions(slug: string, store: GbpStore, items: DriftItemStore): Promise<OpenQuestion[]> {
  const invites = await store.tenantInvites(slug);
  const out: OpenQuestion[] = [];
  for (const connection of await store.connections(slug)) {
    if (connection.revokedAt) continue;
    const item = await items.openFor(slug, connection.ref.locationId);
    if (!item) continue;
    out.push({
      id: item.id,
      location: invites.find((i) => i.id === connection.inviteId)?.locationPosition ?? 1,
      changes: item.changes.map((c) => ({ field: c.field, label: PROFILE_FIELD_LABEL[c.field], after: c.after, ...(c.restores ? { restores: c.restores } : {}) })),
    });
  }
  return out.sort((a, b) => a.location - b.location);
}

/** Null while Google is off for this tenant, before anything is read. */
export async function ownerControlsView(slug: string, deps: OwnerControlsDeps): Promise<OwnerControlsView | null> {
  if (!(deps.enabled ?? gbpOn(slug)) || !deps.store) return null;
  const on: Array<OwnerControlsView["on"][number]> = [];
  for (const permission of GBP_CONNECT_CLASSES) {
    const grant = await deps.store.activeGrant(slug, permission);
    if (grant) on.push({ permission, words: grant.evidence });
  }
  let questions: OpenQuestion[] = [];
  let canApprove = false;
  if (on.some((p) => p.permission === "profile_info")) {
    const items = deps.items();
    // A failed read of the questions never hides the off switches.
    if (items) questions = await openQuestions(slug, deps.store, items).catch(() => []);
    if (questions.length > 0) {
      const plan = await deps.planOf(slug).catch(() => null);
      canApprove = plan !== null && gbpPlanAllows(plan);
    }
  }
  return { on, questions, canApprove };
}

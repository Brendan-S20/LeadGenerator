import type { TierId } from "@/lib/billing/tier-caps";
import { ConsentRecordError } from "@/lib/consent";
import type { Fingerprint } from "@/lib/providers/gbp";
import { restoreFor, type DriftDeps, type DriftInputs, type DriftItemStore } from "./drift";
import type { GbpConnection, GbpStore } from "./store";
import type { ProfileWriteAttemptStore } from "./write-attempts";
import type { WrittenProfile } from "./change-notice-send";
import { attemptsOf, previewProfileSync, syncProfile } from "./sync";
import { gbpOn } from "@/app/_lib/test-site/switch";

/**
 * The owner's decision on a drift item (issue #64, slice 64-B). The caller is the
 * /account server action in `control/account/gbp-drift-actions.ts`, through
 * `appDriftDecideDeps` (`./drift-wiring.ts`). /account lists open items.
 *
 * Approve is the only path here that can write to Google, and only through
 * `syncProfile` with `approvedPlanId` set to the item's own plan id (64-A), so
 * a profile or fact that moved since the item opened is never written. It
 * plans again first: a plan that no longer matches closes the item
 * (`plan_moved`) and writes nothing. The item is claimed as approved before
 * the write and given back when nothing was written, a write that throws
 * included. Both acts are
 * tenant-scoped (a slug that does not own the item changes nothing) and answer
 * `disabled` before they read anything while `GBP_ENABLED` is false.
 */

export interface DriftDecideDeps extends DriftDeps {
  readonly items: DriftItemStore;
  /** As `DriftRunDeps.fingerprint`: without it nothing is compared or written. */
  readonly fingerprint: Fingerprint | null;
  readonly tierOf: (tenantSlug: string) => Promise<TierId | null>;
  readonly inputsOf: (tenantSlug: string) => Promise<DriftInputs | null>;
  /**
   * The 48-hour owner notice for the write (INV-2), called after the write
   * succeeded. Production queues it in the owner notice outbox. Never throws
   * through: a failure here is swallowed, because the profile is already written.
   */
  readonly notify?: (written: WrittenProfile) => Promise<unknown>;
  /** Tests only. Passed to `syncProfile`, which otherwise asks the real gate. */
  readonly noticeReady?: () => Promise<boolean>;
}

export interface DriftDismissDeps {
  readonly enabled?: boolean;
  /** With `attempts`, says whether a write to the item's location is still unresolved. */
  readonly store: GbpStore;
  readonly attempts?: ProfileWriteAttemptStore;
  readonly items: DriftItemStore;
  readonly now?: () => Date;
}

export type DriftDecision =
  | { status: "disabled" }
  /** No open item of this tenant has that id (wrong tenant, already decided, or unknown). */
  | { status: "not_open" }
  /** The connection, tier or confirmed facts needed to plan are not there. Nothing changed. */
  | { status: "refused"; reason: "no_connection" | "not_command" | "no_inputs" | "no_consent" | "revoked" | "no_notice" | "no_key" | "unsettled_write" | "no_record" }
  /** The plan is no longer the one the item named. The item is closed; nothing was written. */
  | { status: "plan_moved" }
  | { status: "approved"; actionId: string }
  /** Google took the change and our log row did not save: the answer stands, and ops was told. */
  | { status: "approved_unlogged" }
  | { status: "dismissed" };

export async function approveDriftItem(args: { tenantSlug: string; itemId: string }, deps: DriftDecideDeps): Promise<DriftDecision> {
  if (!(deps.enabled ?? gbpOn(args.tenantSlug))) return { status: "disabled" };
  const now = deps.now ?? (() => new Date());
  const item = await deps.items.openItem(args.itemId, args.tenantSlug);
  if (!item) return { status: "not_open" };
  const connection: GbpConnection | undefined = (await deps.store.connections(args.tenantSlug)).find((c) => c.ref.locationId === item.locationId && !c.revokedAt);
  if (!connection) return { status: "refused", reason: "no_connection" };
  if (!deps.fingerprint) return { status: "refused", reason: "no_key" };
  const tier = await deps.tierOf(args.tenantSlug);
  const restore = await restoreFor(tier, deps.items, args.tenantSlug, item.locationId, deps.fingerprint);
  // The name is older than Growth's question; it means no plan that may answer.
  if (!restore) return { status: "refused", reason: "not_command" };
  const inputs = await deps.inputsOf(args.tenantSlug);
  if (!inputs) return { status: "refused", reason: "no_inputs" };

  const planArgs = { connection, ...inputs, restore };
  const preview = await previewProfileSync(planArgs, deps);
  if (preview.status === "refused") return { status: "refused", reason: preview.reason === "disabled" ? "no_consent" : preview.reason };
  if (preview.status === "nothing_to_write" || preview.planId !== item.planId) {
    await deps.items.supersede(item.id, args.tenantSlug, now());
    return { status: "plan_moved" };
  }
  // Claimed before the write, so a dismiss (or a second approval) cannot also succeed.
  if (!(await deps.items.decide(item.id, args.tenantSlug, "approved", now()))) return { status: "not_open" };
  // Nothing was written: the question is the owner's to answer again. Best effort; the next drift check asks anew.
  const giveBack = () => deps.items.reopen(item.id, args.tenantSlug).catch(() => {});
  let written;
  try {
    written = await syncProfile({ ...planArgs, approvedPlanId: item.planId }, deps);
  } catch (error) {
    // With `ConsentRecordError` Google has the write, so the claim stands and the owner is not told it failed.
    if (error instanceof ConsentRecordError) return { status: "approved_unlogged" };
    await giveBack();
    throw error;
  }
  if (written.status === "refused") {
    await giveBack();
    return { status: "refused", reason: written.reason === "disabled" ? "no_consent" : written.reason };
  }
  if (written.status !== "written") {
    await giveBack();
    await deps.items.supersede(item.id, args.tenantSlug, now());
    return { status: "plan_moved" };
  }
  try {
    await deps.notify?.({ slug: args.tenantSlug, actionId: written.actionId, changes: written.changes });
  } catch {
    // The profile is already written; the notice failing never undoes it.
  }
  return { status: "approved", actionId: written.actionId };
}

/** The owner declines. Writes nothing to Google. */
export async function dismissDriftItem(args: { tenantSlug: string; itemId: string }, deps: DriftDismissDeps): Promise<DriftDecision> {
  if (!(deps.enabled ?? gbpOn(args.tenantSlug))) return { status: "disabled" };
  // After a lost answer Google may already hold the change, so "leave it as it is" cannot be promised yet.
  const item = await deps.items.openItem(args.itemId, args.tenantSlug);
  if (item && (await attemptsOf(deps).check(args.tenantSlug, item.locationId)) === "held") return { status: "refused", reason: "unsettled_write" };
  const changed = await deps.items.decide(args.itemId, args.tenantSlug, "dismissed", (deps.now ?? (() => new Date()))());
  return changed ? { status: "dismissed" } : { status: "not_open" };
}

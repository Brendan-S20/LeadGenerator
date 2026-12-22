import { loadSubscription } from "@/app/_lib/billing/store";
import { enqueueNotice } from "@/app/_lib/owner-notices/outbox";
import { appOutboxStore } from "@/app/_lib/owner-notices/wiring";
import { appDriftInputsOf } from "./drift-wiring";
import type { ProfilePanelDeps } from "./profile-panel";
import { appGbpStore, liveManagerAdapters } from "./wiring";

/**
 * The owner notice for a write that happened (INV-2, 48 hours): queued, not
 * sent here. The hourly drain (`/api/cron/owner-notices`) sends it and retries
 * until it goes, and only once `GBP_CHANGE_NOTICE_APPROVED` is true. Never throws.
 */
async function queueChangeNotice(written: { slug: string; actionId: string; changes: readonly { field: string; label: string; after: string }[] }): Promise<boolean> {
  const now = new Date();
  return enqueueNotice(appOutboxStore(), {
    tenantSlug: written.slug,
    dedupeKey: written.actionId,
    payload: { kind: "gbp_change", actionId: written.actionId, changes: written.changes.map(({ field, label, after }) => ({ field, label, after })), changedAt: now.toISOString() },
    now,
  });
}

/**
 * Production deps for the /account profile panel (issue #64, slice 64-A).
 * Building them reads nothing and calls nothing; the panel and the approve
 * action check `GBP_ENABLED` before using any of them. Only facts the owner
 * confirmed for the live site reach the planner (`driftInputsOf`).
 */
export function appProfilePanelDeps(): ProfilePanelDeps {
  return {
    store: appGbpStore(),
    gbp: () => liveManagerAdapters().gbp,
    planOf: (slug) => loadSubscription(slug),
    inputsOf: appDriftInputsOf,
    notify: (written) => queueChangeNotice(written),
  };
}

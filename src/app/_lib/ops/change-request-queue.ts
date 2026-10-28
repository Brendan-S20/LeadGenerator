import { changeRequestStore } from "@/app/_lib/change-requests/store";
import { businessDayDueDate, changeRequestDueState, type ChangeRequestDueState } from "@/app/_lib/change-requests/allowance";
import { loadSubscription } from "@/app/_lib/billing/store";
import type { TierId } from "@/lib/providers/billing";
import type { ChangeRequestRow, ChangeRequestsTable } from "@/lib/providers/db";

export interface OpsChangeRequestRow {
  readonly request: ChangeRequestRow;
  readonly tier: TierId;
  readonly dueAt: string;
  readonly dueState: ChangeRequestDueState;
}

/**
 * Open requests with their tier's due date, soonest due first (issue #63).
 * The tier is the tenant's current plan; a tenant with no plan on record
 * falls back to Foundation's turnaround, the longest.
 */
export async function listOpenChangeRequests(
  opts: { now?: Date; store?: ChangeRequestsTable; tierFor?: (slug: string) => Promise<TierId | null> } = {},
): Promise<OpsChangeRequestRow[]> {
  const now = opts.now ?? new Date();
  const tierFor = opts.tierFor ?? (async (slug: string) => (await loadSubscription(slug)).tier);
  const rows = await (opts.store ?? changeRequestStore()).listForOpsOpen();
  const tiers = new Map<string, Promise<TierId | null>>();
  const listed = await Promise.all(
    rows.map(async (request) => {
      let hit = tiers.get(request.slug);
      if (!hit) {
        hit = tierFor(request.slug);
        tiers.set(request.slug, hit);
      }
      const tier = (await hit) ?? "foundation";
      const due = businessDayDueDate(new Date(request.requestedAt), tier);
      return { request, tier, dueAt: due.toISOString(), dueState: changeRequestDueState(due, now) };
    }),
  );
  return listed.sort((a, b) => a.dueAt.localeCompare(b.dueAt) || a.request.id.localeCompare(b.request.id));
}

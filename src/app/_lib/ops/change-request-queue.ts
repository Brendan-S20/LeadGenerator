import { changeRequestStore } from "@/app/_lib/change-requests/store";
import { businessDayDueDate, changeRequestDueState, type ChangeRequestDueState } from "@/app/_lib/change-requests/allowance";
import { loadSubscription } from "@/app/_lib/billing/store";
import type { TierId } from "@/lib/providers/billing";
import type { ChangeRequestRow, ChangeRequestsTable } from "@/lib/providers/db";

export interface OpsChangeRequestRow {
  readonly request: ChangeRequestRow;
  readonly dueAt: string;
  readonly dueState: ChangeRequestDueState;
}

export interface OpenChangeRequestDeps {
  readonly now?: Date;
  readonly store?: Pick<ChangeRequestsTable, "listForOpsOpen">;
  /** The tenant's current tier, which sets the turnaround. Defaults to the billing store. */
  readonly tierFor?: (slug: string) => Promise<TierId | null>;
}

/**
 * Every open request with its due date, soonest due first (issue #63). The due
 * date follows the tenant's current tier; a tenant with no tier reads as
 * Foundation, the longest turnaround, so no request looks earlier than promised.
 */
export async function listOpenChangeRequests(deps: OpenChangeRequestDeps = {}): Promise<OpsChangeRequestRow[]> {
  const now = deps.now ?? new Date();
  const tierFor = deps.tierFor ?? (async (slug: string) => (await loadSubscription(slug)).tier);
  const rows = await (deps.store ?? changeRequestStore()).listForOpsOpen();
  const listed = await Promise.all(
    rows.map(async (request) => {
      const tier = (await tierFor(request.slug)) ?? "foundation";
      const due = businessDayDueDate(new Date(request.requestedAt), tier);
      return { request, dueAt: due.toISOString(), dueState: changeRequestDueState(due, now) };
    }),
  );
  return listed.sort(
    (a, b) => a.dueAt.localeCompare(b.dueAt) || a.request.requestedAt.localeCompare(b.request.requestedAt) || a.request.id.localeCompare(b.request.id),
  );
}

import { takedownStore } from "@/app/_lib/takedown/store";
import type { TakedownRequestRow, TakedownRequestsTable } from "@/lib/providers/db";

/**
 * Issue #98, item 5: the operator's queue of take-down requests, open first.
 * The one caller of the table's cross-tenant `listForOps`, behind the
 * operator gate (ADR-0017's fence). Requester contact is shown to ops only,
 * so ops can reply; it never leaves this view.
 */
export async function listOpsTakedowns(store: () => TakedownRequestsTable = takedownStore): Promise<TakedownRequestRow[]> {
  return store().listForOps();
}

import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import type { TierId } from "@/lib/providers/billing";
import { recordPlanChange } from "@/lib/providers/db/plan-changes";
import { pgHelpersOf } from "@/lib/providers/db/postgres";

/**
 * Issue #62: writes the plan held from a moment, which the period close reads
 * to count overage period by period. A code flag, false. Apply migrations
 * 0077 and 0084 before flipping it: a failed write fails the billing event after
 * it is saved, so without the table every checkout and plan change event would
 * be answered 500 and retried.
 */
export const PLAN_CHANGE_RECORD_LIVE: boolean = false;

export type RecordPlanChange = (slug: string, change: { readonly tier: TierId; readonly at: Date }) => Promise<void>;

/** Null while off, and on the files backend, where nothing reads the record. */
export function planChangeRecorder(live: boolean = PLAN_CHANGE_RECORD_LIVE): RecordPlanChange | null {
  if (!live || selectDataBackend() !== "postgres") return null;
  return async (slug, change) => {
    const helpers = pgHelpersOf(storeDb());
    if (!helpers) throw new Error("The plan history needs the shared adapter.");
    await recordPlanChange(helpers, slug, change);
  };
}

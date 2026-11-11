import { takedownStore } from "@/app/_lib/takedown/store";
import { overdueLabel, overdueTakedowns } from "@/app/_lib/takedown/deadline";
import type { TakedownRequestRow, TakedownRequestsTable } from "@/lib/providers/db";
import type { AttentionGroup } from "./dashboard";

/**
 * Issue #98, item 5: the operator's queue of take-down requests, open first.
 * The one caller of the table's cross-tenant `listForOps`, behind the
 * operator gate (ADR-0017's fence). Requester contact is shown to ops only,
 * so ops can reply; it never leaves this view.
 */
export async function listOpsTakedowns(store: () => TakedownRequestsTable = takedownStore): Promise<TakedownRequestRow[]> {
  return store().listForOps();
}

/**
 * Issue #41: open take-down requests past the 1 business day deadline the
 * prospect notice promises, as a needs-attention group for the overview.
 * Each row points at the prospect page, where Take offline honors it. A
 * read that fails is a problem the operator sees, never an empty group.
 */
export async function takedownsOverdueGroup(now: Date, read: () => Promise<readonly TakedownRequestRow[]> = listOpsTakedowns): Promise<AttentionGroup> {
  let rows: readonly TakedownRequestRow[];
  try {
    rows = await read();
  } catch (err) {
    const reason = err instanceof Error ? err.name : "Error";
    return { modeled: true, rows: [], problem: `The take-down queue could not be read (${reason}), so overdue requests cannot be listed.` };
  }
  return {
    modeled: true,
    rows: overdueTakedowns(rows, now).map((r) => ({
      slug: r.slug,
      primary: r.slug,
      secondary: `Take-down request from ${r.relationship === "owner" ? "the owner" : r.relationship === "staff" ? "someone who works there" : "someone else"}, received ${r.receivedAt.slice(0, 10)}: the notice promises removal within 1 business day.`,
      at: r.receivedAt,
      href: `/ops/prospects/${r.slug}`,
      hrefLabel: "open the business",
      cli: "Take offline with the business's request as the reason, on the prospect page",
      openFor: overdueLabel(r, now),
    })),
  };
}

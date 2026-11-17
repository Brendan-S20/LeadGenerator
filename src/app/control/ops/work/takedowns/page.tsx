import { requireOperator } from "@/app/_lib/ops/require-operator";
import { listOpsHolds, listOpsTakedowns } from "@/app/_lib/ops/takedowns";
import { OpsTakedownsView } from "@/app/control/ops/takedowns/view";

export const dynamic = "force-dynamic";

/**
 * /ops/work/takedowns (was /ops/takedowns; issue #169). Issue #98, item 5: requests from businesses to take their outreach site
 * down. Read only. A request is honored from the prospect's page with Take
 * offline and the "owner asked" reason, which closes it here.
 *
 * Issue #41: each open request shows its deadline (1 business day after it
 * came in, the prospect notice's promise) and is marked overdue past it;
 * the overview's needs-attention queue lists the same rows.
 */
export default async function OpsTakedownsPage() {
  await requireOperator();
  return (
    <OpsTakedownsView
      rows={await listOpsTakedowns().then((r) => ({ rows: r, unread: false })).catch(() => ({ rows: [], unread: true }))}
      holds={await listOpsHolds().catch(() => [])}
      now={new Date()}
    />
  );
}

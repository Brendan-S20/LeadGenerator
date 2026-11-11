import { requireOperator } from "@/app/_lib/ops/require-operator";
import { listIndexingRows, type IndexingListRow } from "@/app/_lib/ops/indexing-list";
import { IndexingList } from "./view";

export const dynamic = "force-dynamic";

/** Issue #41: Brendan's per-site index approval, the list. Read only; each row opens the approval screen. */
export default async function OpsIndexingPage() {
  await requireOperator();
  let rows: IndexingListRow[];
  let unread = false;
  try {
    rows = await listIndexingRows();
  } catch {
    rows = [];
    unread = true;
  }
  return <IndexingList rows={rows} unread={unread} />;
}

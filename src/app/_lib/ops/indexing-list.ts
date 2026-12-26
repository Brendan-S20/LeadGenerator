import { indexApproval, siteListed } from "@/app/_lib/indexing/approve";
import { servesAsOutreach } from "@/app/_lib/publish/outreach";
import { defaultPublishSource, readPublishable } from "@/app/_lib/publish/pages";
import { publishStore } from "@/app/_lib/publish/store";
import type { IndexApprovalState } from "@/lib/providers/db/indexing";
import type { TenantStatus } from "@/lib/providers/db/types";

/**
 * Issue #41: every tenant that could be indexed, for /ops/indexing. Live
 * (published) sites, plus any site that still holds an approval while not
 * live, so a revoke is always reachable. Read only, behind the operator gate
 * (ADR-0017's fence): the one cross-tenant walk is the audit source's slug
 * list, which /ops already uses.
 */

export interface IndexingListRow {
  readonly slug: string;
  readonly status: TenantStatus | null;
  readonly approval: IndexApprovalState;
  readonly outreach: boolean;
  /** What the public host does now, by the same rule it serves from. */
  readonly listed: boolean;
}

export async function listIndexingRows(): Promise<IndexingListRow[]> {
  const store = publishStore();
  const rows: IndexingListRow[] = [];
  for (const slug of (await defaultPublishSource().listSlugs()).sort()) {
    let status: TenantStatus | null = null;
    try {
      status = (await store.state(slug)).status;
    } catch {
      status = null;
    }
    const approval = await indexApproval(slug);
    if (status !== "live" && approval.approvedAt === null) continue;
    const outreach = await servesAsOutreach(slug);
    let listed = false;
    if (status === "live" && !outreach && approval.approvedAt !== null) {
      const read = await readPublishable(slug);
      listed = read.ok && (await siteListed(slug, approval, read.site));
    }
    rows.push({ slug, status, approval, outreach, listed });
  }
  return rows;
}

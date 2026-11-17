import { requireOperator } from "@/app/_lib/ops/require-operator";
import { currentWriteSession, opsSessionCookieValue } from "@/app/_lib/ops/write-session";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { listOpenChangeRequests, listRecentDoneChangeRequests } from "@/app/_lib/ops/change-requests";
import { listOpsHolds, listOpsTakedowns, mediaKindsFor } from "@/app/_lib/ops/takedowns";
import { collectDashboard } from "@/app/_lib/ops/dashboard";
import { parseWorkFilter, workQueue } from "@/app/_lib/ops/work-queue";
import { auditFailedBanner } from "@/app/control/ops/uploads/banners";
import { WorkQueueView } from "./work-queue-view";

export const dynamic = "force-dynamic";

/**
 * /ops/work, the Work queue (issue #171, phase 4 of #167). One list of every
 * task: take-down requests, change requests, Home's needs-attention groups
 * and the businesses waiting on their owner, with filters for Today, Overdue,
 * Awaiting customer and Completed. Every read is one that already exists
 * (`work-queue.ts` names them); a read that fails is a problem the page
 * shows, never an empty list. The one write is the change request's status
 * form, unchanged, to the allowlisted `/ops/change-requests/act`.
 */
export default async function OpsWorkQueuePage({ searchParams }: { searchParams: Promise<{ filter?: string | string[]; audit?: string | string[] }> }) {
  await requireOperator();
  const q = await searchParams;
  const now = new Date();
  const [takedowns, open, done, dashboard, write, cookie] = await Promise.all([
    listOpsTakedowns().catch(() => null),
    listOpenChangeRequests({ now }).catch(() => null),
    listRecentDoneChangeRequests().catch(() => null),
    collectDashboard(),
    currentWriteSession(),
    opsSessionCookieValue(),
  ]);
  const csrf = write && cookie ? opsCsrfToken(cookie) : null;
  // Issue #257: the photo holds and, for Remove for good, where each named photo lives.
  const holds = await listOpsHolds().catch(() => null);
  const mediaKinds = await mediaKindsFor(takedowns ?? [], holds ?? []);
  const view = workQueue({
    now,
    takedowns,
    openChangeRequests: open,
    doneChangeRequests: done,
    needsAttention: dashboard.needsAttention,
    names: dashboard.businessNames ?? new Map(),
    stages: dashboard.stagesBySlug ?? new Map(),
    holds,
    mediaKinds,
  });
  return (
    <WorkQueueView
      view={view}
      filter={parseWorkFilter(q.filter)}
      now={now}
      write={write}
      csrf={csrf}
      auditNote={auditFailedBanner(q.audit)}
    />
  );
}

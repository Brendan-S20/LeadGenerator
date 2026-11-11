import { notFound } from "next/navigation";
import { requireOperator } from "@/app/_lib/ops/require-operator";
import { currentWriteSession, opsSessionCookieValue } from "@/app/_lib/ops/write-session";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { indexingReview } from "@/app/_lib/ops/indexing-review";
import { isIndexApprover } from "@/app/_lib/indexing/approver";
import { loadProspect } from "@/app/_lib/sites/store";
import { auditFailedBanner } from "../../uploads/banners";
import { indexingBanner } from "../copy";
import { IndexingDetail } from "../view";

export const dynamic = "force-dynamic";

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

/**
 * /ops/indexing/<slug>: one site's approval screen (issue #41, ADR-0055).
 * The exact pages, the QA gate result and the facts the LocalBusiness
 * markup is built from, for every session; Approve and Revoke only for a
 * write-capable named operator, posting to `/ops/publishing/act` with the
 * per-session CSRF token; the Approve form only for the configured approver
 * (Brendan's operator id, `OPS_INDEX_APPROVER_ID`), which the write handler
 * checks again. A malformed or unknown slug is the same `notFound()` as
 * everywhere else in the console.
 */
export default async function OpsIndexingDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ idx?: string | string[]; audit?: string | string[] }>;
}) {
  await requireOperator();
  const { slug } = await params;
  if (!SLUG.test(slug) || (await loadProspect(slug)) === null) notFound();
  const review = await indexingReview(slug);
  const write = await currentWriteSession();
  const cookieValue = write ? await opsSessionCookieValue() : null;
  const csrf = write && cookieValue ? opsCsrfToken(cookieValue) : null;
  const q = await searchParams;
  return (
    <IndexingDetail
      review={review}
      write={csrf ? { csrf } : null}
      approver={write !== null && isIndexApprover(write.operator.id)}
      banner={indexingBanner(q.idx)}
      auditNote={auditFailedBanner(q.audit)}
    />
  );
}

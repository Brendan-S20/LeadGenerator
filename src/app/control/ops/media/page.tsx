import { requireOperator } from "@/app/_lib/ops/require-operator";
import { currentWriteSession, opsSessionCookieValue } from "@/app/_lib/ops/write-session";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { loadStockLibraryForOps, loadStockUsageForOps } from "@/app/_lib/ops/stock";
import { stockPreviewDeps } from "@/app/_lib/ops/stock-preview";
import { collectDashboardNames } from "@/app/_lib/ops/business-names";
import { auditFailedBanner } from "@/app/control/ops/uploads/banners";
import { bytesBanner, takedownBanner } from "@/app/control/ops/stock/banners";
import { firstParam } from "./media-review";
import { parseStockFilter, StockMediaView } from "./stock-view";

export const dynamic = "force-dynamic";

/**
 * /ops/media (was /ops/stock; issue #169), the stock library, rebuilt as
 * thumbnails and one review view (issue #171). ADR-0020 decision 3,
 * ADR-0022 decision 6a, INV-29 bounds 3, 6 and 7, INV-28 clause 5 amendment.
 *
 * Read for everyone signed in. A write-capable named operator also gets the
 * decision in the review view: approve a pending photo with the affirmed
 * bound-3 attestation, reject a pending photo, withdraw an approved one, each
 * through `POST /ops/stock/act` or its confirm step, exactly as before. A
 * read-only session sees no form, and the write handler refuses it anyway.
 *
 * `?status=` filters (Pending by default) and `?review=<id>` opens one photo;
 * both are GET links. `audit`, `bytes`, `id`, `takedown`, `sites` and `open`
 * come from `stock-write.ts`'s redirect and still draw their banners.
 */
type StockPageQuery = Record<"status" | "review" | "audit" | "bytes" | "id" | "takedown" | "sites" | "open", string | string[] | undefined>;

export default async function OpsStockPage({ searchParams }: { searchParams: Promise<Partial<StockPageQuery>> }) {
  await requireOperator();
  const q = await searchParams;
  const view = await loadStockLibraryForOps();
  const reviewId = firstParam(q.review) ?? null;
  const session = await currentWriteSession();
  const cookieValue = session ? await opsSessionCookieValue() : null;
  const csrf = session && cookieValue ? opsCsrfToken(cookieValue) : null;
  let previews = false;
  try {
    previews = (await stockPreviewDeps()) !== null;
  } catch {
    // No stock store in this process: the grid shows placeholders, not broken images.
  }
  let usage: string[] | null = null;
  if (reviewId && view.state === "ready") {
    const slugs = await loadStockUsageForOps(reviewId);
    if (slugs) {
      const names = await collectDashboardNames();
      usage = slugs.map((s) => names.get(s) ?? s);
    }
  }
  return (
    <StockMediaView
      view={view}
      filter={parseStockFilter(firstParam(q.status))}
      reviewId={reviewId}
      usage={usage}
      write={session && csrf ? { operator: session.operator, csrf } : null}
      previews={previews}
      banners={{ bytes: bytesBanner(q), takedown: takedownBanner(q), audit: auditFailedBanner(q.audit) }}
    />
  );
}

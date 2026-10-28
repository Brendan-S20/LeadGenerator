import { notFound } from "next/navigation";
import { requireOperator } from "@/app/_lib/ops/require-operator";
import { currentWriteSession, opsSessionCookieValue } from "@/app/_lib/ops/write-session";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { loadProspectDetail } from "@/app/_lib/ops/candidates";
import { loadTenantExtras } from "@/app/_lib/ops/tenant-detail";
import { opsSiteHref } from "@/app/_lib/ops/site-view";
import { CandidatesSection, ProspectSummary, SECTION_CSS, TenantExtrasSection } from "./sections";
import { readRegenerateDiscard } from "@/app/_lib/sites/store";
import { auditFailedBanner } from "../../uploads/banners";
import { GenerationControls } from "./generation-controls";
import { generationBanner } from "./generation-banners";
import { PreviewLinkControls, previewLinkResult } from "./preview-link-controls";

/**
 * /ops/prospects/<slug>. One prospect's crawl, read only.
 *
 * Shows the listing's own summary row when a `facts.json` exists, then the
 * DISCOVER candidates grouped by field with per-field provenance, then the
 * crawl log as aggregates. The loader (`src/app/_lib/ops/candidates.ts`)
 * decides what may reach the screen: the crawled domain never does and a
 * source URL arrives as its path only (compliance ruling 2026-09-23d,
 * condition 4).
 *
 * Issue #56: under the generation controls, the preview link step
 * (`./preview-link-controls.tsx`), a form only for a write-capable session.
 *
 * No form, no action, no button that changes anything. The raw-token cookie
 * is acceptable only while `/ops` stays read only (STATE.md, and the ruling
 * recorded in `../../layout.tsx`); a write control here would require the
 * derived, expiring operator session first.
 *
 * The stored site view (`./site/[[...path]]/route.ts`) is linked from here
 * when the site store holds a ready site for the slug. It is a plain GET
 * link to a read-only view, not a control.
 *
 * Refusal posture: a missing token, an invalid slug and a slug with neither
 * file all end in the same `notFound()`, so nothing distinguishes "no such
 * prospect" from "not allowed to look".
 */

export const dynamic = "force-dynamic";

export default async function OpsProspectDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{
    gen?: string | string[];
    spent?: string | string[];
    notice?: string | string[];
    kept?: string | string[];
    takedown?: string | string[];
    audit?: string | string[];
    intake?: string | string[];
    link?: string | string[];
    preview_email?: string | string[];
  }>;
}) {
  await requireOperator();
  const { slug } = await params;
  const detail = await loadProspectDetail(slug);
  if (detail.status === "not_found") notFound();
  const extras = await loadTenantExtras(detail.slug);

  // A write-capable named session draws the generation controls; a read-only
  // session (the shared passphrase) sees the read-only note. The CSRF token is
  // derived server-side from the operator's own session cookie, never from a URL,
  // and the write handler recomputes it from the same cookie.
  const write = await currentWriteSession();
  const cookieValue = write ? await opsSessionCookieValue() : null;
  const csrf = write && cookieValue ? opsCsrfToken(cookieValue) : null;
  // The last write's outcome and spend (`generationBanner`), and the
  // audit=failed line beside it, never instead of it (ADR-0024 decision 3).
  const q = await searchParams;
  const banner = generationBanner(q);
  const auditNote = auditFailedBanner(q.audit);
  const discard = await readRegenerateDiscard(detail.slug);

  return (
    <main>
      <style>{SECTION_CSS}</style>
      <p className="ops-note" style={{ marginBottom: 8 }}>
        <a href="/ops/prospects">All prospects</a>
      </p>
      <div className="ops-head">
        <h1 className="ops-mono ops-slug">{detail.slug}</h1>
        <span className="ops-note" style={{ margin: 0 }}>
          {write ? "Write-capable operator." : "Read only."}
        </span>
      </div>
      <p className="ops-note">
        {detail.prospect?.generation === "ready" ? (
          <a href={opsSiteHref(detail.slug, "/")}>View the stored site</a>
        ) : (
          "No ready site is stored for this prospect."
        )}
      </p>
      <GenerationControls
        slug={detail.slug}
        row={detail.prospect}
        write={csrf ? { csrf } : null}
        banner={banner}
        auditNote={auditNote}
        discard={discard}
      />
      <PreviewLinkControls slug={detail.slug} row={detail.prospect} write={csrf ? { csrf } : null} result={previewLinkResult(q)} />
      <ProspectSummary row={detail.prospect} />
      <TenantExtrasSection slug={detail.slug} extras={extras} />
      <CandidatesSection view={detail.candidates} />
    </main>
  );
}

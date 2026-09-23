import { notFound } from "next/navigation";
import { requireOperator } from "@/app/_lib/ops/require-operator";
import { loadProspectDetail } from "@/app/_lib/ops/candidates";
import { CandidatesSection, ProspectSummary, SECTION_CSS } from "./sections";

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
 * No form, no action, no button that changes anything. The raw-token cookie
 * is acceptable only while `/ops` stays read only (STATE.md, and the ruling
 * recorded in `../../layout.tsx`); a write control here would require the
 * derived, expiring operator session first.
 *
 * Refusal posture: a missing token, an invalid slug and a slug with neither
 * file all end in the same `notFound()`, so nothing distinguishes "no such
 * prospect" from "not allowed to look".
 */

export const dynamic = "force-dynamic";

export default async function OpsProspectDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  await requireOperator();
  const { slug } = await params;
  const detail = await loadProspectDetail(slug);
  if (detail.status === "not_found") notFound();

  return (
    <main>
      <style>{SECTION_CSS}</style>
      <p className="ops-note" style={{ marginBottom: 8 }}>
        <a href="/ops/prospects">All prospects</a>
      </p>
      <div className="ops-head">
        <h1 className="ops-mono ops-slug">{detail.slug}</h1>
        <span className="ops-note" style={{ margin: 0 }}>
          Read only.
        </span>
      </div>
      <ProspectSummary row={detail.prospect} />
      <CandidatesSection view={detail.candidates} />
    </main>
  );
}

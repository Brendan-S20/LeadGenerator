import { notFound } from "next/navigation";
import { shopEnabled } from "@/app/_lib/shop/flag";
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
import { PackControls, packResult } from "./pack-controls";
import { tenantDomainForOps } from "@/app/_lib/ops/domains";
import { DOMAIN_BLOCK_CSS, DomainBlock, domainResult } from "../../domains/domain-block";
import { publishReadiness } from "@/app/_lib/publish/outreach";
import { PublishingControls } from "./publishing-controls";
import { publishingBanner } from "./publishing-copy";
import { loadFactEditView } from "@/app/_lib/ops/fact-edit-view";
import { FactEditSection, factEditBanner } from "./fact-edit-section";
import { opsCallView } from "@/app/_lib/call-tracking/ops";
import { callTrackingStore } from "@/app/_lib/call-tracking/wiring";
import { CALL_TRACKING_LIVE } from "@/app/_lib/call-tracking/flag";
import { OpsCallTrackingSection } from "./call-tracking-section";
import { loadProspect } from "@/app/_lib/sites/store";
import { ownerTimeZone } from "@/lib/geo/us-states";
import { opsReplyView } from "@/app/_lib/review-replies/ops";
import { ReviewRepliesBlock } from "./review-replies-block";
import { opsSmsViewIfLive } from "@/app/_lib/sms/ops";
import { smsStore, SMS_LIVE_NOW } from "@/app/_lib/sms/wiring";
import { OpsSmsSection } from "./sms-section";
import { loadSiteStatuses } from "@/app/_lib/ops/site-status";
import { loadFactsKind, pagesReviewOf, prospectStatusOf } from "@/app/_lib/ops/prospect-status";
import { AccessNote } from "../../_components/access-note";
import { STATUS_SUMMARY_CSS, StatusSummary } from "../../_components/status-summary";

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
 * Issue #100: the tenant's own domain, when it has one, with the same facts,
 * records and operator controls as /ops/domains.
 * Issue #98: under the Publishing block, the readiness dry run for every
 * session, and Publish and Take offline for a write-capable one
 * (`./publishing-controls.tsx`).
 *
 * Every form here posts to an INV-28 clause 5 allowlisted act route and is
 * drawn only for a write-capable named session, with its per-session CSRF
 * token; a read-only session sees the same page with no form.
 *
 * Issue #99: the fact edit section (`./fact-edit-section.tsx`): the facts
 * on record, the owner's open reports, the edit history, and for a
 * write-capable session the edit form (POST `/ops/facts/act`, ADR-0039).
 *
 * The stored site view (`./site/[[...path]]/route.ts`) is linked from here
 * when the site store holds a ready site for the slug. It is a plain GET
 * link to a read-only view, not a control.
 *
 * Issue #168: the status block under the heading is the status model's four
 * dimensions for this business (`prospect-status.ts`), and the access line
 * says what this session can do here: the forms below write for a named
 * operator and are hidden for the shared passphrase.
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
    pack?: string | string[];
    domain?: string | string[];
    pub?: string | string[];
    requests?: string | string[];
    facts?: string | string[];
    edit?: string | string[];
    cr?: string | string[];
    correction?: string | string[];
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
  const domainRow = await tenantDomainForOps(detail.slug);
  const domainLine = domainResult(q.domain);
  // Issue #98: the readiness dry run reads and never writes.
  const readiness = await publishReadiness(detail.slug).catch(() => null);
  const pubBanner = publishingBanner(q.pub, q.requests);
  const factView = await loadFactEditView(detail.slug);
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : null);
  const factsCode = one(q.facts);
  // Issue #11: the call log, read only, in the business's own zone.
  const callView = CALL_TRACKING_LIVE ? await opsCallView(detail.slug, callTrackingStore()) : null;
  const callZone = CALL_TRACKING_LIVE ? ownerTimeZone((await loadProspect(detail.slug).catch(() => null))?.facts.region) : "";
  // Issue #12: texting, read only; reads nothing while SMS_TEXT_BACK_LIVE (and CALL_TRACKING_LIVE) is off.
  const smsView = await opsSmsViewIfLive(detail.slug, SMS_LIVE_NOW, smsStore);
  // Issue #69: read only; reads nothing while REVIEW_REPLIES_LIVE is false.
  const replyView = await opsReplyView(detail.slug);
  // Issue #168: the status model from the same reads the list makes, plus the
  // confirm step's gate and whether the owner's review matches the served version.
  const siteStatus = (await loadSiteStatuses([detail.slug])).bySlug.get(detail.slug) ?? null;
  const factsKind = detail.prospect ? await loadFactsKind(detail.slug) : null;
  const publishing = extras.publishing;
  const pagesReview = publishing?.kind === "read" ? pagesReviewOf(publishing.review, readiness?.ref ?? null) : null;
  const status = detail.prospect ? prospectStatusOf(detail.prospect, siteStatus, factsKind, pagesReview) : null;

  return (
    <main>
      <style>{SECTION_CSS}</style>
      <style>{STATUS_SUMMARY_CSS}</style>
      <p className="ops-note" style={{ marginBottom: 8 }}>
        <a href="/ops/businesses">All businesses</a>
        {/* Issue #175: the tenant's product catalog, linked only while SHOP_ENABLED is on. */}
        {shopEnabled() ? (
          <>
            {" · "}
            <a href={`/ops/shop/catalog/${detail.slug}`}>Shop catalog</a>
          </>
        ) : null}
      </p>
      <div className="ops-head">
        <h1 className="ops-mono ops-slug">{detail.slug}</h1>
        <AccessNote write={write} pageHasActions={true} />
      </div>
      {detail.prospect ? <StatusSummary model={status} /> : null}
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
        auditNote={factsCode ? null : auditNote}
        discard={discard}
      />
      <PreviewLinkControls slug={detail.slug} row={detail.prospect} write={csrf ? { csrf } : null} result={previewLinkResult(q)} />
      <PackControls slug={detail.slug} row={detail.prospect} write={csrf ? { csrf } : null} result={packResult(q)} />
      <p className="ops-note">
        {/* Issue #219: a claimed tenant's photo-upload link. The next page shows who it goes to, then sends. */}
        <a href={`/ops/uploads/link?slug=${detail.slug}`}>Send photo link</a>
      </p>
      {domainRow || domainLine ? (
        <div id="domain">
          <style>{DOMAIN_BLOCK_CSS}</style>
          {domainLine ? (
            <p className="ops-dom-banner" role="status">
              {domainLine}
            </p>
          ) : null}
          {domainRow ? <DomainBlock row={domainRow} write={csrf ? { csrf } : null} from="prospect" showTenant={false} /> : null}
        </div>
      ) : null}
      <FactEditSection
        slug={detail.slug}
        view={factView}
        write={csrf ? { csrf } : null}
        banner={factEditBanner(factsCode)}
        savedEditId={factsCode === "saved" ? one(q.edit) : null}
        linkRequestId={one(q.cr)}
        auditNote={factsCode ? auditNote : null}
        correctionUnresolved={one(q.correction) === "unresolved"}
      />
      <ProspectSummary row={detail.prospect} />
      <TenantExtrasSection
        slug={detail.slug}
        extras={extras}
        publishing={
          <PublishingControls
            slug={detail.slug}
            readiness={readiness}
            write={csrf ? { csrf } : null}
            banner={pubBanner}
            auditNote={pubBanner ? auditNote : null}
          />
        }
      />
      {callView ? <OpsCallTrackingSection view={callView} timeZone={callZone} live={CALL_TRACKING_LIVE} /> : null}
      {smsView ? <OpsSmsSection view={smsView} timeZone={callZone || ownerTimeZone(null)} live={SMS_LIVE_NOW} /> : null}
      <ReviewRepliesBlock view={replyView} />
      <CandidatesSection view={detail.candidates} />
    </main>
  );
}

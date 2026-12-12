import { notFound } from "next/navigation";
import { shopEnabled } from "@/app/_lib/shop/flag";
import { requireOperator } from "@/app/_lib/ops/require-operator";
import { currentWriteSession, opsSessionCookieValue } from "@/app/_lib/ops/write-session";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { loadProspectDetail } from "@/app/_lib/ops/candidates";
import { loadTenantExtras } from "@/app/_lib/ops/tenant-detail";
import { opsSiteHref } from "@/app/_lib/ops/site-view";
import { ActionLogBlock, CandidatesSection, PhotosBlock, PracticeAreaBlock, ProspectSummary, PublishingBlock, SECTION_CSS, SubscriptionBlock } from "./sections";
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
import { loadSubscription } from "@/app/_lib/billing/store";
import { OpsSmsSection } from "./sms-section";
import { loadSiteStatuses } from "@/app/_lib/ops/site-status";
import { loadFactsKind, pagesReviewOf, prospectStatusOf } from "@/app/_lib/ops/prospect-status";
import { AccessNote } from "../../_components/access-note";
import { STATUS_SUMMARY_CSS } from "../../_components/status-summary";
import { nextActionOf, recordHref, type BusinessTab } from "@/app/_lib/ops/business-list";
import { businessTasksBySlug } from "@/app/_lib/ops/business-tasks";
import { activityOf, ACTIVITY_ACTIONS } from "@/app/_lib/ops/business-activity";
import { lifecycleLedger, type LedgerRow } from "@/app/_lib/ops/customer-write";
import { loadRequestInbox } from "@/app/_lib/ops/request-inbox-read";
import { isOpen, requestsForSlug } from "@/app/_lib/ops/request-inbox";
import { ActivityPanel, publicUrlOf, RecordAnswers, RecordHeader, RecordTabs, RECORD_CSS, RequestsPanel, tabFromQuery } from "./record-view";

const TENANT_ROOT = process.env.TENANT_ROOT_DOMAIN ?? "customerready.app";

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
 * Issue #170: the record is seven tabs on this one address (`?tab=`):
 * Overview, Facts, Site, Requests, Photos, Billing & domain, Activity
 * (`record-view.tsx`). The header answers what is public, what the business
 * approved, what is paid and the next safe action. Each control sits on the
 * tab of the state it changes, with its own typed confirm unchanged; a write
 * route's redirect lands on the tab its result belongs to (`tabFromQuery`).
 * The slug and the crawl internals are under Diagnostics on Overview.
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
    live?: string | string[];
    requests?: string | string[];
    facts?: string | string[];
    edit?: string | string[];
    cr?: string | string[];
    correction?: string | string[];
    tab?: string | string[];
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
  const pubBanner = publishingBanner(q.pub, q.requests, q.live);
  const factView = await loadFactEditView(detail.slug);
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : null);
  const factsCode = one(q.facts);
  // Issue #11: the call log, read only, in the business's own zone.
  const callView = CALL_TRACKING_LIVE ? await opsCallView(detail.slug, callTrackingStore()) : null;
  const callZone = CALL_TRACKING_LIVE ? ownerTimeZone((await loadProspect(detail.slug).catch(() => null))?.facts.region) : "";
  // Issue #12: texting, read only; reads nothing while SMS_TEXT_BACK_LIVE (and CALL_TRACKING_LIVE) is off.
  const smsView = await opsSmsViewIfLive(detail.slug, SMS_LIVE_NOW, smsStore, {
    calls: callTrackingStore,
    mainAccountSid: process.env.TWILIO_ACCOUNT_SID,
  }, () => loadSubscription(detail.slug));
  // Issue #69: read only; reads nothing while REVIEW_REPLIES_LIVE is false.
  const replyView = await opsReplyView(detail.slug);
  // Issue #168: the status model from the same reads the list makes, plus the
  // confirm step's gate and whether the owner's review matches the served version.
  const siteStatus = (await loadSiteStatuses([detail.slug])).bySlug.get(detail.slug) ?? null;
  const factsKind = detail.prospect ? await loadFactsKind(detail.slug) : null;
  const publishing = extras.publishing;
  const pagesReview = publishing?.kind === "read" ? pagesReviewOf(publishing.review, readiness?.ref ?? null) : null;
  const status = detail.prospect ? prospectStatusOf(detail.prospect, siteStatus, factsKind, pagesReview) : null;

  // Issue #170: the tab, the header's next action and public address, and the reads only some tabs need.
  const tab: BusinessTab = tabFromQuery(q);
  const now = new Date();
  const tasks = detail.prospect ? ((await businessTasksBySlug(now)).get(detail.slug) ?? []) : [];
  const stage = status?.stage ?? null;
  const next = detail.prospect ? nextActionOf({ prospect: detail.prospect, site: siteStatus, stage, tasks }) : null;
  const publicUrl = publicUrlOf(detail.slug, siteStatus?.publish.bucket ?? null, siteStatus?.domain ?? null, TENANT_ROOT);
  const name = detail.prospect?.businessName ?? detail.slug;
  const inbox = tab === "requests" || tab === "activity" ? await loadRequestInbox(now).catch(() => null) : null;
  const linked = inbox ? requestsForSlug(inbox.rows, detail.slug) : [];
  const writeCtl = csrf ? { csrf } : null;

  let activity: { entries: ReturnType<typeof activityOf>["entries"]; unread: string[] } | null = null;
  if (tab === "activity") {
    const ledger = lifecycleLedger();
    let rows: readonly LedgerRow[] | null = null;
    if (ledger) rows = await ledger.list({ actions: ACTIVITY_ACTIONS, target: detail.slug, since: new Date(0) }).catch(() => null);
    const last = publishing?.kind === "read" ? publishing.last : null;
    activity = activityOf({
      ledger: rows,
      requests: linked,
      factEdits:
        factView.kind === "ready" && factView.history
          ? factView.history.map((h) => ({ at: new Date(h.edit.createdAt).toISOString(), by: h.edit.operatorName, fields: h.fieldLabels, source: h.sourceLabel }))
          : null,
      photoActions: extras.actions.map((a) => ({ at: a.performedAt, action: a.action, notified: a.notifiedAt !== null })),
      lastPublish: last ? { at: last.at, action: last.action, result: last.result, actor: last.actor } : null,
      generation: { finishedAt: detail.prospect?.finishedAt ?? null, failedAt: detail.prospect?.failure?.at ?? null },
      plan: { claimedAt: extras.subscription.claimedAt, startedAt: extras.subscription.startedAt, canceledAt: extras.subscription.canceledAt },
    });
    if (inbox === null) activity.unread.push("the requests");
  }

  return (
    <main>
      <style>{SECTION_CSS}</style>
      <style>{STATUS_SUMMARY_CSS}</style>
      <style>{RECORD_CSS}</style>
      <RecordHeader name={name} publicUrl={publicUrl} next={next} aside={<AccessNote write={write} pageHasActions={true} />} />
      <RecordTabs slug={detail.slug} current={tab} counts={{ requests: linked.length || undefined }} />

      {tab === "overview" ? (
        <section className="br-panel" aria-label="Overview">
          {detail.prospect ? (
            <RecordAnswers model={status} publicUrl={publicUrl} domain={siteStatus?.domain ?? null} next={next} />
          ) : (
            <p className="ops-note">This slug has crawl candidates but no business record yet, so there is no status to show.</p>
          )}
          {tasks.length > 0 ? (
            <>
              <h2 className="np-h3">Open tasks</h2>
              <ul className="ops-list">
                {tasks.map((t) => (
                  <li key={t.key}>
                    {t.overdue ? <span className="ops-err">Late: </span> : null}
                    {t.task}: {t.detail} {t.href ? <a href={t.href}>{t.actionLabel}</a> : <span className="ops-note">{t.cli}</span>}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          <h2 className="np-h3">Go to</h2>
          <ul className="br-links">
            <li>
              <a className="ops-btn ops-btn-s" href={recordHref(detail.slug, "facts")}>
                Facts and their sources
              </a>
            </li>
            <li>
              {detail.prospect?.generation === "ready" ? (
                <a className="ops-btn ops-btn-s" href={opsSiteHref(detail.slug, "/")}>
                  View the stored site
                </a>
              ) : (
                <span className="ops-note">No ready site is stored for this business.</span>
              )}
            </li>
            <li>
              <a className="ops-btn ops-btn-s" href="/ops/businesses/offers">
                Offers (Businesses tab)
              </a>
            </li>
            <li>
              <a className="ops-btn ops-btn-s" href="/ops/businesses/command">
                Command work
              </a>
            </li>
            {/* Issue #175: the tenant's product catalog, linked only while SHOP_ENABLED is on. */}
            {shopEnabled() ? (
              <li>
                <a className="ops-btn ops-btn-s" href={`/ops/shop/catalog/${detail.slug}`}>
                  Shop catalog
                </a>
              </li>
            ) : null}
          </ul>
          {q.intake === "created" || q.intake === "existing" ? (
            <p className="ops-note" role="status">
              {q.intake === "created" ? "Business record created from the request. Its facts are unconfirmed until the owner confirms them." : "This request's business already had a record; nothing new was made."}
            </p>
          ) : null}
          <details className="ops-diag">
            <summary>Diagnostics</summary>
            <div>
              <p className="ops-note">
                Slug <span className="ops-mono">{detail.slug}</span>. Record {detail.prospect?.record ?? "none"}. Vertical{" "}
                <span className="ops-mono">{detail.prospect?.vertical ?? "not recorded"}</span>.
              </p>
              <CandidatesSection view={detail.candidates} />
            </div>
          </details>
        </section>
      ) : null}

      {tab === "facts" ? (
        <section className="br-panel" aria-label="Facts tab">
          <FactEditSection
            slug={detail.slug}
            view={factView}
            write={writeCtl}
            banner={factEditBanner(factsCode)}
            savedEditId={factsCode === "saved" ? one(q.edit) : null}
            linkRequestId={one(q.cr)}
            auditNote={factsCode ? auditNote : null}
            correctionUnresolved={one(q.correction) === "unresolved"}
          />
          {extras.practiceArea ? <PracticeAreaBlock view={extras.practiceArea} /> : null}
        </section>
      ) : null}

      {tab === "site" ? (
        <section className="br-panel" aria-label="Site tab">
          <p className="ops-note">
            {detail.prospect?.generation === "ready" ? (
              <>
                <a href={opsSiteHref(detail.slug, "/")}>Preview the stored site</a> before you regenerate or publish. The readiness check under
                Publishing is a dry run and changes nothing.
              </>
            ) : (
              "No ready site is stored for this business yet."
            )}
          </p>
          <GenerationControls slug={detail.slug} row={detail.prospect} write={writeCtl} banner={banner} auditNote={factsCode ? null : auditNote} discard={discard} />
          <PreviewLinkControls slug={detail.slug} row={detail.prospect} write={writeCtl} result={previewLinkResult(q)} />
          <PackControls slug={detail.slug} row={detail.prospect} write={writeCtl} result={packResult(q)} />
          <PublishingBlock extras={extras} />
          <PublishingControls slug={detail.slug} readiness={readiness} write={writeCtl} banner={pubBanner} auditNote={pubBanner ? auditNote : null} />
          <ProspectSummary row={detail.prospect} />
          {callView ? <OpsCallTrackingSection view={callView} timeZone={callZone} live={CALL_TRACKING_LIVE} /> : null}
          {smsView ? <OpsSmsSection view={smsView} timeZone={callZone || ownerTimeZone(null)} live={SMS_LIVE_NOW} /> : null}
          <ReviewRepliesBlock view={replyView} />
        </section>
      ) : null}

      {tab === "requests" ? (
        <RequestsPanel
          linked={linked}
          suggested={inbox ? inbox.rows.filter((r) => isOpen(r.triage.status) && r.matches.some((m) => m.slug === detail.slug)) : []}
          businesses={inbox?.businesses ?? []}
          changeRequests={factView.kind === "ready" ? factView.changeRequests : null}
          slug={detail.slug}
        />
      ) : null}

      {tab === "photos" ? (
        <section className="br-panel" aria-label="Photos tab">
          <p className="ops-note">
            {/* Issue #219: a claimed tenant's photo-upload link. The next page shows who it goes to, then sends. */}
            <a className="ops-btn ops-btn-s" href={`/ops/uploads/link?slug=${detail.slug}`}>
              Send photo link
            </a>{" "}
            Owner photos are reviewed in <a href="/ops/media/uploads">Media, Owner uploads</a>.
          </p>
          <PhotosBlock slug={detail.slug} extras={extras} />
          <ActionLogBlock extras={extras} />
        </section>
      ) : null}

      {tab === "billing" ? (
        <section className="br-panel" aria-label="Billing and domain tab">
          <SubscriptionBlock extras={extras} />
          <p className="ops-note">
            Pause, cancel and plan notices are on <a href="/ops/businesses/subscriptions">Businesses, Subscriptions</a>, each with its own
            typed confirm.
          </p>
          <h2 className="np-h3 ops-sec">Own domain</h2>
          {domainRow || domainLine ? (
            <div id="domain">
              <style>{DOMAIN_BLOCK_CSS}</style>
              {domainLine ? (
                <p className="ops-dom-banner" role="status">
                  {domainLine}
                </p>
              ) : null}
              {domainRow ? <DomainBlock row={domainRow} write={writeCtl} from="prospect" showTenant={false} /> : null}
            </div>
          ) : (
            <p className="ops-empty">No own domain is set for this business. It is served at its platform address.</p>
          )}
        </section>
      ) : null}

      {tab === "activity" && activity ? <ActivityPanel entries={activity.entries} unread={activity.unread} /> : null}
    </main>
  );
}

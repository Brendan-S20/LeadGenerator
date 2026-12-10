import { NextResponse, type NextRequest } from "next/server";
import { loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import type { LiveCheck } from "@/app/_lib/publish/live-check";
import { hasDialablePhone, publishOutreach, type OutreachOutcome } from "@/app/_lib/publish/outreach";
import { readPublishable } from "@/app/_lib/publish/pages";
import { OPERATOR_UNPUBLISH_CAUSES, publishSite, unpublishTenant, type OperatorUnpublishCause, type PublishOutcome, type UnpublishOutcome } from "@/app/_lib/publish/publish";
import { takedownStore } from "@/app/_lib/takedown/store";
import { holdsStore } from "@/app/_lib/takedown/holds";
import type { SitePhotoHoldsTable, TakedownRequestsTable } from "@/lib/providers/db";
import { approveIndexing, revokeIndexing, type IndexApproveOutcome, type IndexRevokeOutcome, type IndexRevokeReason } from "@/app/_lib/indexing/approve";
import { isIndexApprover } from "@/app/_lib/indexing/approver";
import { refusalBody } from "@/app/_lib/preview-gate";
import type { ResolvedOpsSession } from "./accounts-db";
import { isSameOrigin, verifyOpsCsrf } from "./csrf";
import { OPS_SESSION_COOKIE } from "./gate";
import { originOf } from "./session-cookie";
import { recordOpsAudit, withAuditFlag } from "./write-audit";

/**
 * The operator's Publish and Take offline (issue #98, the ADR-0034 amendment,
 * INV-28 clause 5 allowlist). Reached only from
 * `src/app/control/ops/publishing/act/route.ts`, whose first statement is
 * `requireWriteOperator()`; this function receives the resolved, live,
 * write-capable operator and never re-derives capability. A read-only session
 * gets the 404 at the route and mutates nothing.
 *
 * Both verbs change what the public sees, so both take the TYPED-SLUG
 * confirm: a mismatch writes nothing and comes back to the prospect page.
 * CSRF (origin plus the per-session token) is checked first.
 *
 *   publish       Unclaimed (subscription `none`): the outreach publish,
 *                 `publishOutreach`, with no plan and no owner review.
 *                 Claimed: the owner's path, `publishSite`, which needs the
 *                 owner's current review of these exact bytes, so ops can
 *                 republish after a fix only when the owner has reviewed it,
 *                 never over a stale review. Both refuse `launch_hold` while
 *                 `PUBLISH_LIVE` is false, and both refuse a site with no
 *                 dialable phone (#54). The actor is `operator:<id>`.
 *
 *   take_offline  `unpublishTenant` with `operator_hold` or
 *                 `owner_takedown_request`. Billing is not read or written:
 *                 a paying owner's plan carries on, and only the public host
 *                 goes back behind the share token. A take-down request
 *                 honored this way closes the slug's open requests.
 *
 *   approve_indexing  Issue #41, ADR-0055: Brendan's per-site index
 *                 approval, `approveIndexing`. Only the configured approver
 *                 (`isIndexApprover`, Brendan's operator id) reaches it; any
 *                 other write operator gets the ops 404 before the body is
 *                 read further. Typed-slug confirm, since it changes what
 *                 search engines see. Refused unless the site is live, its
 *                 pages exist and the QA gate passes.
 *
 *   revoke_indexing  One click, no typed confirm, open to every write
 *                 operator: `revokeIndexing` with the reason `operator`, and
 *                 the public host is noindex on its next request. A Take
 *                 offline also revokes, inside `unpublishTenant`, with its
 *                 cause as the reason, so a site that comes back later is
 *                 noindex until Brendan approves it again.
 *
 *   photo_hold    Issue #257: "Hold this photo" in /ops/media, for a
 *                 complaint that came in by email. A manual hold (no
 *                 request) on one of this tenant's media ids, with the
 *                 operator's reason in the audit row (0067 keeps no reason
 *                 column). The photo serves as the plain placeholder from the
 *                 next request. No typed confirm: it hides, never deletes,
 *                 and Restore undoes it.
 *
 *   photo_restore Issue #257, the Work queue's Restore: releases the hold
 *                 as `restored`, so the photo serves again on the next page
 *                 view, and closes the request it came from as `declined`
 *                 (the photo stays). Remove for good is not here: it is the
 *                 existing owner withdraw (`/ops/uploads/act`) or stock
 *                 withdraw (`/ops/stock/act`), which close the hold and the
 *                 request themselves.
 *
 *   takedown_decline  Issue #257: closes one open request as `declined`
 *                 without taking the site down. A hold the request opened
 *                 is released as `restored` with it.
 *
 *                 A text request is fixed in the facts first, then
 *                 declined here (the ops note on /ops/work/takedowns).
 *
 * One `ops_audit` row per publish attempt that reached the publish step
 * (published or refused, since a refusal writes its own ledger row), per
 * site taken offline, and per index approve and revoke (the audit row the
 * spec asks for: who, when, action and the page list; the 0057 ledger holds
 * the same). A typed-slug mismatch, a bad body and a site that was not live
 * write nothing and record nothing.
 */

export const PUBLISH_WRITE_ACTIONS = [
  "publish",
  "take_offline",
  "approve_indexing",
  "revoke_indexing",
  "photo_hold",
  "photo_restore",
  "takedown_decline",
] as const;
export type PublishWriteAction = (typeof PUBLISH_WRITE_ACTIONS)[number];

export const PUBLISH_AUDIT = {
  publish: "site.publish",
  takeOffline: "site.take_offline",
  indexApprove: "site.index_approve",
  indexRevoke: "site.index_revoke",
  photoHold: "takedown.photo_hold",
  photoRestore: "takedown.photo_restore",
  decline: "takedown.decline",
} as const;

/** The longest hold reason the audit row keeps. */
export const HOLD_REASON_MAX = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const MAX_BODY_BYTES = 4096;

export interface PublishWriteDeps {
  readonly subscription: (slug: string) => Promise<Pick<SubscriptionRecord, "state">>;
  readonly outreach: (slug: string, actor: string) => Promise<OutreachOutcome>;
  readonly owner: (slug: string, actor: string) => Promise<PublishOutcome>;
  /** Whether the publishable record has a dialable phone (#54), for the owner's path. */
  readonly ownerPhone: (slug: string) => Promise<boolean>;
  readonly unpublish: (slug: string, cause: OperatorUnpublishCause, actor: string, onIndexRevoke?: (outcome: IndexRevokeOutcome) => void) => Promise<UnpublishOutcome>;
  /** Closes the slug's open take-down requests; returns how many. */
  readonly closeRequests: (slug: string, resolvedBy: string, at: Date) => Promise<number>;
  /** Issue #41: Brendan's index approval and its revoke. */
  readonly approveIndex: (slug: string, actor: string) => Promise<IndexApproveOutcome>;
  readonly revokeIndex: (slug: string, actor: string, reason: IndexRevokeReason) => Promise<IndexRevokeOutcome>;
  /** Omitted, `isIndexApprover` over `OPS_INDEX_APPROVER_ID`. */
  readonly approver?: (operatorId: string) => boolean;
  /** Issue #257: the requests and photo holds. Omitted, this backend's. */
  readonly requests?: () => TakedownRequestsTable;
  readonly holds?: () => SitePhotoHoldsTable;
  /** Issue #257: whether this media id is one of the tenant's own (drawn on its site, or in its owner or stock rows). Omitted, read. */
  readonly ownsMedia?: (slug: string, mediaId: string) => Promise<boolean>;
  /**
   * Issue #41: one anonymous read of the public address right after a publish.
   * A report for ops only; it never changes the outcome. Omitted, no check.
   */
  readonly liveCheck?: (slug: string) => Promise<LiveCheck>;
  readonly now?: () => Date;
}

export const defaultPublishWriteDeps: PublishWriteDeps = {
  subscription: (slug) => loadSubscription(slug),
  outreach: (slug, actor) => publishOutreach(slug, actor),
  owner: (slug, actor) => publishSite(slug, actor),
  ownerPhone: async (slug) => {
    const read = await readPublishable(slug);
    return read.ok && hasDialablePhone(read.site.record.facts.phone);
  },
  unpublish: (slug, cause, actor, onIndexRevoke) => unpublishTenant(slug, cause, actor, onIndexRevoke ? { onIndexRevoke } : {}),
  closeRequests: (slug, resolvedBy, at) => takedownStore().resolveOpenForTenant(slug, { resolution: "taken_offline", resolvedBy, at }),
  approveIndex: (slug, actor) => approveIndexing(slug, actor),
  revokeIndex: (slug, actor, reason) => revokeIndexing(slug, actor, reason),
};

/** The standard ops refusal: a 404, never a 405 or a 401, per ADR-0008. */
export function publishWriteRefusal(): NextResponse {
  return new NextResponse(refusalBody(), {
    status: 404,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store, private",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}

function seeOther(req: NextRequest, path: string): NextResponse {
  const res = NextResponse.redirect(new URL(path, originOf(req)), 303);
  res.headers.set("cache-control", "no-store, private");
  res.headers.set("x-robots-tag", "noindex, nofollow");
  return res;
}

async function readForm(req: NextRequest): Promise<URLSearchParams | null> {
  const type = (req.headers.get("content-type") ?? "").toLowerCase();
  if (!type.startsWith("application/x-www-form-urlencoded")) return null;
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null;
  let text: string;
  try {
    text = await req.text();
  } catch {
    return null;
  }
  if (text.length > MAX_BODY_BYTES) return null;
  return new URLSearchParams(text);
}

const isAction = (v: string): v is PublishWriteAction => (PUBLISH_WRITE_ACTIONS as readonly string[]).includes(v);
const isCause = (v: string): v is OperatorUnpublishCause => (OPERATOR_UNPUBLISH_CAUSES as readonly string[]).includes(v);

export async function applyPublishWrite(req: NextRequest, gate: ResolvedOpsSession, deps: PublishWriteDeps = defaultPublishWriteDeps): Promise<Response> {
  if (!isSameOrigin(req)) return publishWriteRefusal();
  const cookieValue = req.cookies.get(OPS_SESSION_COOKIE)?.value ?? "";
  const body = await readForm(req);
  if (body === null) return publishWriteRefusal();
  if (!verifyOpsCsrf(cookieValue, body.get("csrf"))) return publishWriteRefusal();

  const action = body.get("action") ?? "";
  const slug = body.get("slug") ?? "";
  if (!isAction(action) || !SLUG.test(slug)) return publishWriteRefusal();
  const base = `/ops/prospects/${slug}`;

  if (action === "take_offline") {
    const cause = body.get("cause") ?? "";
    if (!isCause(cause)) return publishWriteRefusal();
    if (body.get("typedSlug") !== slug) return seeOther(req, `${base}?pub=confirm_mismatch`);
    return takeOffline(req, slug, cause, gate, deps);
  }

  if (action === "revoke_indexing") return revokeIndex(req, slug, gate, deps);
  if (action === "photo_hold") {
    const mediaId = body.get("mediaId") ?? "";
    const reason = (body.get("reason") ?? "").trim();
    if (!UUID.test(mediaId)) return publishWriteRefusal();
    if (reason.length < 1 || reason.length > HOLD_REASON_MAX) return seeOther(req, `/ops/media/uploads?hold=need_reason`);
    return holdPhoto(req, slug, mediaId, reason, gate, deps);
  }
  if (action === "photo_restore" || action === "takedown_decline") {
    const requestId = body.get("requestId") ?? "";
    const mediaId = body.get("mediaId") ?? "";
    if ((requestId !== "" && !UUID.test(requestId)) || (mediaId !== "" && !UUID.test(mediaId))) return publishWriteRefusal();
    if (action === "photo_restore" && mediaId === "") return publishWriteRefusal();
    if (action !== "photo_restore" && requestId === "") return publishWriteRefusal();
    return closeTakedown(req, slug, action, requestId === "" ? null : requestId, mediaId === "" ? null : mediaId, gate, deps);
  }
  if (action === "approve_indexing") {
    // Brendan only (ADR-0055 decision 1). The same 404 as every other refusal.
    if (!(deps.approver ?? isIndexApprover)(gate.operator.id)) return publishWriteRefusal();
    if (body.get("typedSlug") !== slug) return seeOther(req, `/ops/indexing/${slug}?idx=confirm_mismatch`);
    return approveIndex(req, slug, gate, deps);
  }

  if (body.get("typedSlug") !== slug) return seeOther(req, `${base}?pub=confirm_mismatch`);
  return publish(req, slug, gate, deps);
}

async function publish(req: NextRequest, slug: string, gate: ResolvedOpsSession, deps: PublishWriteDeps): Promise<Response> {
  const base = `/ops/prospects/${slug}`;
  const actor = `operator:${gate.operator.id}`;
  let path: "outreach" | "owner";
  try {
    path = (await deps.subscription(slug)).state === "none" ? "outreach" : "owner";
  } catch {
    return seeOther(req, `${base}?pub=failed`);
  }

  let outcome: OutreachOutcome | PublishOutcome;
  if (path === "outreach") {
    outcome = await deps.outreach(slug, actor);
  } else {
    // #54 on the owner's path too: call-only launch, so no phone, no publish.
    // Checked here so the operator's republish cannot pass a site the owner's
    // own publish will refuse once #78 lands.
    if (!(await deps.ownerPhone(slug).catch(() => false))) return seeOther(req, `${base}?pub=refused_no_phone`);
    outcome = await deps.owner(slug, actor);
  }

  const live: LiveCheck | null = outcome.ok && deps.liveCheck ? await deps.liveCheck(slug).catch((): LiveCheck => "unreachable") : null;
  const detail = outcome.ok
    ? { slug, path, outcome: "live", ref: outcome.ref, publishedAt: outcome.publishedAt, ...(live ? { liveCheck: live } : {}) }
    : { slug, path, outcome: "refused", reason: outcome.reason, rules: outcome.rules };
  const audited = await recordOpsAudit({ operatorId: gate.operator.id, action: PUBLISH_AUDIT.publish, target: slug, detail });
  const result = outcome.ok ? `published_${path}` : `refused_${outcome.reason}`;
  // `live` rides only when the check ran and did not see a 200, so the result line can say so.
  const liveFlag = live !== null && live !== "ok" ? `&live=${live}` : "";
  return seeOther(req, withAuditFlag(`${base}?pub=${result}${liveFlag}`, audited));
}

async function takeOffline(req: NextRequest, slug: string, cause: OperatorUnpublishCause, gate: ResolvedOpsSession, deps: PublishWriteDeps): Promise<Response> {
  const base = `/ops/prospects/${slug}`;
  const actor = `operator:${gate.operator.id}`;
  // Issue #41: `unpublishTenant` revokes the index approval with this cause and
  // reports how it went, so the audit row below says so (`not_run` means the
  // unpublish never reached it).
  let indexRevoked: IndexRevokeOutcome | "not_run" = "not_run";
  const outcome = await deps.unpublish(slug, cause, actor, (o) => {
    indexRevoked = o;
  });
  if (outcome === "not_live") return seeOther(req, `${base}?pub=not_live`);
  if (outcome === "failed") return seeOther(req, `${base}?pub=offline_failed`);

  // Every honored take-down closes the slug's open requests; a hold leaves them for ops.
  let requestsClosed: number | "failed" = 0;
  if (cause === "owner_takedown_request") {
    try {
      requestsClosed = await deps.closeRequests(slug, actor, (deps.now ?? (() => new Date()))());
    } catch {
      requestsClosed = "failed";
    }
  }
  const audited = await recordOpsAudit({
    operatorId: gate.operator.id,
    action: PUBLISH_AUDIT.takeOffline,
    target: slug,
    detail: { slug, cause, outcome, requestsClosed, indexRevoked },
  });
  const closed = requestsClosed === "failed" ? "&requests=failed" : "";
  // Issue #251: `recorded` is a site that was already paused; the reason now stands over a plan resume.
  const result = outcome === "recorded" ? `recorded_${cause}` : `offline_${cause}`;
  return seeOther(req, withAuditFlag(`${base}?pub=${result}${closed}`, audited));
}

async function approveIndex(req: NextRequest, slug: string, gate: ResolvedOpsSession, deps: PublishWriteDeps): Promise<Response> {
  const base = `/ops/indexing/${slug}`;
  const actor = `operator:${gate.operator.id}`;
  const outcome = await deps.approveIndex(slug, actor);
  const detail = outcome.ok
    ? { slug, action: "approve", outcome: "approved", paths: outcome.paths, at: outcome.at }
    : { slug, action: "approve", outcome: "refused", reason: outcome.reason, rules: outcome.rules };
  const audited = await recordOpsAudit({ operatorId: gate.operator.id, action: PUBLISH_AUDIT.indexApprove, target: slug, detail });
  const result = outcome.ok ? "approved" : `refused_${outcome.reason}`;
  return seeOther(req, withAuditFlag(`${base}?idx=${result}`, audited));
}

async function revokeIndex(req: NextRequest, slug: string, gate: ResolvedOpsSession, deps: PublishWriteDeps): Promise<Response> {
  const base = `/ops/indexing/${slug}`;
  const actor = `operator:${gate.operator.id}`;
  const outcome = await deps.revokeIndex(slug, actor, "operator");
  if (outcome === "not_approved") return seeOther(req, `${base}?idx=not_approved`);
  const audited = await recordOpsAudit({
    operatorId: gate.operator.id,
    action: PUBLISH_AUDIT.indexRevoke,
    target: slug,
    detail: { slug, action: "revoke", outcome, reason: "operator" },
  });
  return seeOther(req, withAuditFlag(`${base}?idx=${outcome === "revoked" ? "revoked" : "revoke_failed"}`, audited));
}

// ------------------------------------------------------------ issue #257

const requestsOf = (deps: PublishWriteDeps) => (deps.requests ?? takedownStore)();
const holdsOf = (deps: PublishWriteDeps) => (deps.holds ?? holdsStore)();

/** Whether the id is drawn on this tenant's site or is one of its own owner or stock rows. Loaded on first use. */
async function defaultOwnsMedia(slug: string, mediaId: string): Promise<boolean> {
  const { mediaIdsIn } = await import("@/app/_lib/photos/promote");
  const { readServedSite } = await import("@/app/_lib/sites/store");
  const { galleryShowingFor, photoTablesFor } = await import("@/app/_lib/photos/wiring");
  const served = await readServedSite(slug).catch(() => null);
  if (served && mediaIdsIn(served.pages).has(mediaId)) return true;
  if ((await galleryShowingFor()(slug).catch(() => new Set<string>())).has(mediaId)) return true;
  const owner = await photoTablesFor()
    .ownerMedia.getById(slug, mediaId)
    .catch(() => null);
  return owner !== null && owner.slug === slug;
}

async function holdPhoto(req: NextRequest, slug: string, mediaId: string, reason: string, gate: ResolvedOpsSession, deps: PublishWriteDeps): Promise<Response> {
  const back = "/ops/media/uploads";
  if (!(await (deps.ownsMedia ?? defaultOwnsMedia)(slug, mediaId).catch(() => false))) return seeOther(req, `${back}?hold=not_found`);
  const at = (deps.now ?? (() => new Date()))();
  try {
    await holdsOf(deps).hold(slug, { mediaId, requestId: null, heldBy: `operator:${gate.operator.id}`, at });
  } catch (err) {
    const kind = err instanceof Error && "kind" in err ? String((err as { kind: unknown }).kind) : "error";
    return seeOther(req, `${back}?hold=${kind === "conflict" ? "already" : "failed"}`);
  }
  const audited = await recordOpsAudit({ operatorId: gate.operator.id, action: PUBLISH_AUDIT.photoHold, target: `${slug}/${mediaId}`, detail: { slug, mediaId, reason } });
  return seeOther(req, withAuditFlag(`${back}?hold=held`, audited));
}

async function closeTakedown(
  req: NextRequest,
  slug: string,
  action: "photo_restore" | "takedown_decline",
  requestId: string | null,
  mediaId: string | null,
  gate: ResolvedOpsSession,
  deps: PublishWriteDeps,
): Promise<Response> {
  const back = "/ops/work";
  const actor = `operator:${gate.operator.id}`;
  const at = (deps.now ?? (() => new Date()))();
  let released = false;
  let closed = false;
  try {
    // Restore names the photo; Decline releases the hold its own request opened, if one is open.
    let id = mediaId;
    if (id === null && requestId !== null) {
      id = (await holdsOf(deps).openForTenant(slug)).find((h) => h.requestId === requestId)?.mediaId ?? null;
    }
    if (id !== null) released = (await holdsOf(deps).release(slug, id, { outcome: "restored", releasedBy: actor, at })) !== null;
    if (requestId !== null) {
      closed = await requestsOf(deps).resolveOne(slug, requestId, { resolution: "declined", resolvedBy: actor, at });
    }
  } catch {
    if (!released && !closed) return seeOther(req, `${back}?takedown=failed`);
  }
  if (!released && !closed) return seeOther(req, `${back}?takedown=nothing_open`);
  const auditAction = action === "photo_restore" ? PUBLISH_AUDIT.photoRestore : PUBLISH_AUDIT.decline;
  const audited = await recordOpsAudit({
    operatorId: gate.operator.id,
    action: auditAction,
    target: requestId ?? `${slug}/${mediaId}`,
    detail: { slug, requestId, mediaId, holdReleased: released, requestClosed: closed },
  });
  const result = action === "photo_restore" ? "restored" : "declined";
  return seeOther(req, withAuditFlag(`${back}?takedown=${result}`, audited));
}

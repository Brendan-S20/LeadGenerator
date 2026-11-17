import { NextResponse, type NextRequest } from "next/server";
import { selectDataBackend, type DataBackend } from "@/app/_lib/data-backend";
import type { OwnerBytesStore as ProviderOwnerBytesStore } from "@/lib/providers/storage/types";
import { approvePhotos, rejectPhotos, type ReviewReport } from "@/app/_lib/photos/review";
import { mediaIdsIn, promoteOwnerPhotos, type PromoteDeps, type PromoteOutcome, type PromoteRefusal, type SkippedPhoto } from "@/app/_lib/photos/promote";
import type { TenantFacts } from "@/app/_lib/photos/link";
import { controlOrigin } from "@/app/_lib/photos/cli";
import type { ReviewTables } from "@/app/_lib/photos/review-tables";
import type { PhotoTables } from "@/app/_lib/photos/tables";
import {
  ownerBytesFor,
  photoTablesFor,
  promoteDepsFor,
  reviewTablesFor,
  storeTenantFacts,
} from "@/app/_lib/photos/wiring";
import { refusalBody } from "@/app/_lib/preview-gate";
import { closeRemovedHold, type RemovedHoldResult } from "./takedown-holds";
import { writeOpsAudit, type OpsAuditEntry, type ResolvedOpsSession } from "./accounts-db";
import { isSameOrigin, verifyOpsCsrf } from "./csrf";
import { OPS_SESSION_COOKIE } from "./gate";
import { originOf } from "./session-cookie";
import { afterResolve, recordOpsAudit, thrownKind, withAuditFlag } from "./write-audit";
import {
  defaultPhotoLinkSendDeps,
  RECEIPT_COOKIE,
  RECEIPT_COOKIE_PATH,
  RECEIPT_MAX_AGE_SECONDS,
  revokePhotoLinks,
  sealReceipt,
  sendPhotoLink,
  type PhotoLinkSendDeps,
} from "./photo-link-send";

/**
 * Owner-photo console writes, the second write-control surface (ADR-0022
 * decision 6b, INV-28 clause 5 amendment). Reached only from
 * `src/app/control/ops/uploads/act/route.ts`, whose first statement is
 * `requireWriteOperator()`; this function receives the resolved, live,
 * write-capable operator (`gate`) and never re-derives capability. A read-only
 * `OPS_TOKEN` session is refused at the route before it reaches here, and
 * mutates nothing (the load-bearing gate, mutation-proven in `act/route.test.ts`).
 *
 * It reuses the exact photo logic the CLI calls, UNCHANGED: `approvePhotos`
 * then `promoteOwnerPhotos` (the ADR-0019 decision 6 re-dress and promote: no
 * model call, full QA gate, atomic swap, the action_log row on the site_photos
 * grant, and the no_email_sender refusal in postgres mode without a
 * transactional sender), `rejectPhotos` (decision 3: the stored object is
 * removed), and the withdraw takedown (bytes removed, row marked withdrawn,
 * then the B4 promote drops the frame). Send photo link and its Revoke (issue
 * #219) live in `./photo-link-send.ts`: the CLI's mint, link email and revoke,
 * with every refusal the CLI has (no sender, no or malformed Reply-To, the
 * real-owner gate with its `cr-test-` test path), the recipient locked to the
 * claimed account, a confirm page first, and the link never shown. It replaces
 * the earlier bare "Mint link", which skipped the real-owner gate.
 *
 * Two ledgers on every customer-affecting write. The consent-bound `action_log`
 * row with its `consent_grant_id` is written by the promote, unchanged (INV-1
 * site_photos amendment). ALONGSIDE it, this module writes one `ops_audit` row
 * naming the operator (condition 2), never removing or duplicating the
 * consent-bound row.
 *
 * FRICTION on the customer's own live property (condition 5): withdraw requires
 * the operator to type the tenant slug on the confirm page; reject of a pending
 * (never served) photo carries a plain confirm; approve of a pending photo is
 * not destructive but does change the live site via the promote, so it carries
 * an explicit confirm checkbox on its form. CSRF (origin plus per-session
 * token) is checked on every write.
 *
 * OUTCOME REPORTING (slice 4 review follow-up, sprint 2026-09-27-ee): approve
 * and withdraw redirect with what the promote actually did (`?approve=` and
 * `?withdraw=`, see `approveResultOf` and `withdrawResultOf`), as mint always
 * has. An approval recorded while the promote refused, say no_email_sender in
 * postgres mode without a live sender, is reported as recorded and not on the
 * site, never as success.
 *
 * EVERY RECORDED WRITE IS AUDITED (condition 2, sprint 2026-09-27-ff). Once a
 * write is recorded (a review status moved, a stored object removed, a link row
 * minted), its ops_audit row is written on every path, including when a later
 * step (the promote, the served read, the link email) throws. The thrown step is
 * named in `detail` (`promote: "threw"` and so on) with the error's class from
 * `thrownKind`, never its message. The audit write goes through `recordOpsAudit`,
 * which never throws: an audit failure cannot hide the outcome the redirect
 * reports, and it adds `audit=failed` to that redirect instead.
 */

export const PHOTO_WRITE_ACTIONS = ["approve", "reject", "withdraw", "send_link", "revoke_link"] as const;
export type PhotoWriteAction = (typeof PHOTO_WRITE_ACTIONS)[number];

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_BODY_BYTES = 4096;

function isPhotoWriteAction(value: string): value is PhotoWriteAction {
  return (PHOTO_WRITE_ACTIONS as readonly string[]).includes(value);
}

/** The standard ops refusal: a 404, never a 405 or a 401, per ADR-0008. */
export function photoWriteRefusal(): NextResponse {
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

/** The urlencoded form body, byte-capped, or null. The URL is never read: only
 * the request body carries the CSRF token and the fields. */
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

// ------------------------------------------------------------------- deps

export interface PhotoWriteDeps {
  readonly backend: DataBackend;
  readonly tables: PhotoTables;
  readonly review: ReviewTables;
  readonly bytes: ProviderOwnerBytesStore;
  readonly promote: PromoteDeps;
  readonly tenant: TenantFacts;
  readonly audit: (entry: OpsAuditEntry) => Promise<void>;
  /** Issue #257: Remove for good's last step, closing the photo's hold and requests. Omitted, `closeRemovedHold`. */
  readonly closeHold?: (slug: string, mediaId: string, actor: string, at: Date) => Promise<RemovedHoldResult>;
  readonly now?: () => Date;
}

/**
 * The wiring the console uses, resolved per request from `DATA_BACKEND`, exactly
 * as `scripts/photo-link.ts` binds the CLI (ADR-0017: one variable). May throw
 * when the backend does not carry the review tables (postgres before the join
 * point) or the owner bytes store is not wired; the caller turns that into a
 * refusal, so a misconfigured process writes nothing.
 */
export function defaultPhotoWriteDeps(): PhotoWriteDeps {
  const backend = selectDataBackend();
  return {
    backend,
    tables: photoTablesFor(backend),
    review: reviewTablesFor(backend),
    bytes: ownerBytesFor(backend),
    promote: promoteDepsFor(backend),
    tenant: storeTenantFacts(backend),
    audit: (entry) => writeOpsAudit(entry),
  };
}

// ------------------------------------------------------------------ handler

export async function applyPhotoWrite(
  req: NextRequest,
  gate: ResolvedOpsSession,
  resolveDeps: () => PhotoWriteDeps = defaultPhotoWriteDeps,
  resolveLinkDeps: () => PhotoLinkSendDeps = defaultPhotoLinkSendDeps,
  /** Test seam for Send photo link's ops_audit writer; unset, `recordOpsAudit` uses its own default. */
  audit?: (entry: OpsAuditEntry) => Promise<void>,
): Promise<Response> {
  // CSRF, both halves: origin first, then the per-session token over the cookie
  // value on this request. SameSite=Lax already blocks the cookie cross-site.
  if (!isSameOrigin(req)) return photoWriteRefusal();
  const cookieValue = req.cookies.get(OPS_SESSION_COOKIE)?.value ?? "";
  const body = await readForm(req);
  if (body === null) return photoWriteRefusal();
  if (!verifyOpsCsrf(cookieValue, body.get("csrf"))) return photoWriteRefusal();

  const action = body.get("action") ?? "";
  const slug = body.get("slug") ?? "";
  if (!isPhotoWriteAction(action) || !SLUG.test(slug)) return photoWriteRefusal();

  // Issue #219: Send photo link and Revoke need only the link tables and the
  // transactional sender, not the review wiring, so they resolve their own.
  if (action === "send_link" || action === "revoke_link") {
    let linkDeps: PhotoLinkSendDeps;
    try {
      linkDeps = resolveLinkDeps();
    } catch {
      return seeOther(req, `/ops/uploads/link?slug=${slug}&result=not_wired`);
    }
    if (action === "revoke_link") {
      if (body.get("confirm") !== "1") return seeOther(req, `/ops/uploads/link?slug=${slug}`);
      return revokeLink(req, slug, gate, linkDeps, audit);
    }
    // The confirm page is the only way here: without its confirm the POST
    // bounces back to it and nothing is minted.
    if (body.get("confirm") !== "1") return seeOther(req, `/ops/uploads/link?slug=${slug}`);
    return sendLink(req, slug, body.get("notARealOwner") === "1", gate, linkDeps, cookieValue, audit);
  }

  let deps: PhotoWriteDeps;
  try {
    deps = resolveDeps();
  } catch {
    // Review tables or the owner bytes store are not wired in this process:
    // nothing is claimed, nothing is written, nothing is audited.
    return seeOther(req, "/ops/uploads?photo=not_wired");
  }

  const id = body.get("id") ?? "";
  if (!UUID.test(id)) return photoWriteRefusal();

  if (action === "approve") {
    // Not destructive, but the promote changes the live site, so an explicit
    // confirm is required; a plain checkbox, not a typed slug.
    if (body.get("confirm") !== "1") return seeOther(req, "/ops/uploads");
    return approve(req, slug, id, gate, deps);
  }

  if (action === "withdraw") {
    // A takedown on the customer's own live property: the typed tenant slug is
    // the friction (condition 5). Without it, bounce to the confirm page.
    if (body.get("typedSlug") !== slug) {
      return seeOther(req, `/ops/uploads/confirm?action=withdraw&slug=${slug}&id=${id}`);
    }
    return withdraw(req, slug, id, gate, deps);
  }

  // reject: a pending photo, never served, so a plain confirm, not a typed slug.
  if (body.get("confirm") !== "1") {
    return seeOther(req, `/ops/uploads/confirm?action=reject&slug=${slug}&id=${id}`);
  }
  return reject(req, slug, id, gate, deps);
}

// -------------------------------------------------------------------- verbs

async function approve(req: NextRequest, slug: string, id: string, gate: ResolvedOpsSession, deps: PhotoWriteDeps): Promise<Response> {
  const operator = gate.operator.displayName;
  let report: ReviewReport;
  try {
    report = await approvePhotos(slug, [id], operator, {
      tables: deps.tables,
      review: deps.review,
      bytes: deps.bytes,
      ...(deps.now ? { now: deps.now } : {}),
    });
  } catch {
    return seeOther(req, "/ops/uploads?photo=failed");
  }
  const approved = report.moved.length + report.already.length > 0;
  if (!approved) return seeOther(req, `/ops/uploads?approve=${notApprovedResultOf(report)}`);

  // Fire the ADR-0019 decision 6 re-dress and promote, UNCHANGED: full QA
  // gate, atomic swap, the action_log row on the site_photos grant, and the
  // no_email_sender refusal in postgres mode. A qa_failed or a no_email_sender
  // leaves the served site as it was; the approval stands and is audited. The
  // redirect carries what the promote actually did, so a recorded approval is
  // never reported as a photo on the site when it is not.
  const entry = { operatorId: gate.operator.id, action: "photo.approve", target: `${slug}/${id}` } as const;
  let outcome: PromoteOutcome;
  try {
    outcome = await promoteOwnerPhotos(slug, deps.promote);
  } catch (err) {
    // The approval is recorded, so its ops_audit row is written even though the
    // promote threw (condition 2), naming the throw by class, never by message.
    const audited = await recordOpsAudit({ ...entry, detail: { slug, mediaId: id, promote: "threw", error: thrownKind(err) } }, deps.audit);
    return seeOther(req, withAuditFlag("/ops/uploads?approve=promote_error", audited));
  }
  const placed = await servedPlacement(slug, id, outcome, deps);
  const audited = await recordOpsAudit({ ...entry, detail: { slug, mediaId: id } }, deps.audit);
  const result = approveResultOf(id, outcome, placed !== null);
  const where = await approvePlacementQuery(slug, id, outcome, placed, deps);
  return seeOther(req, withAuditFlag(`/ops/uploads?approve=${result}${where}`, audited));
}

async function reject(req: NextRequest, slug: string, id: string, gate: ResolvedOpsSession, deps: PhotoWriteDeps): Promise<Response> {
  const operator = gate.operator.displayName;
  const entry = { operatorId: gate.operator.id, action: "photo.reject", target: `${slug}/${id}` } as const;
  // `rejectPhotos` removes the stored object BEFORE it moves the review status
  // (decision 3). If the status move then throws, the object is already gone: a
  // recorded, destructive write that condition 2 must audit. The tracker is how
  // this module learns the removal landed without forking `rejectPhotos`.
  let bytesRemoved = false;
  let rejected = false;
  try {
    const report = await rejectPhotos(slug, [id], operator, {
      tables: deps.tables,
      review: deps.review,
      bytes: afterResolve(deps.bytes, "remove", () => {
        bytesRemoved = true;
      }),
      ...(deps.now ? { now: deps.now } : {}),
    });
    rejected = report.moved.length + report.already.length > 0;
  } catch (err) {
    if (!bytesRemoved) return seeOther(req, "/ops/uploads?photo=failed");
    const audited = await recordOpsAudit({ ...entry, detail: { slug, mediaId: id, bytesRemoved: true, reject: "threw", error: thrownKind(err) } }, deps.audit);
    return seeOther(req, withAuditFlag("/ops/uploads?photo=failed", audited));
  }
  if (rejected) {
    const audited = await recordOpsAudit({ ...entry, detail: { slug, mediaId: id } }, deps.audit);
    return seeOther(req, withAuditFlag("/ops/uploads", audited));
  }
  return seeOther(req, "/ops/uploads");
}

async function withdraw(req: NextRequest, slug: string, id: string, gate: ResolvedOpsSession, deps: PhotoWriteDeps): Promise<Response> {
  const now = deps.now ?? (() => new Date());
  const entry = { operatorId: gate.operator.id, action: "photo.withdraw", target: `${slug}/${id}` } as const;
  let row: Awaited<ReturnType<PhotoTables["ownerMedia"]["getById"]>>;
  try {
    row = await deps.tables.ownerMedia.getById(slug, id);
  } catch {
    return seeOther(req, "/ops/uploads?photo=failed");
  }
  if (!row) return seeOther(req, "/ops/uploads?withdraw=not_found");

  // What this request has recorded so far. A re-run on a row that is already
  // withdrawn records nothing new (the object went the first time), so it is
  // not audited again, as before. A first withdraw is recorded from the moment
  // the object is removed, and from then on every path writes its ops_audit row
  // (condition 2), whichever later step throws.
  const firstWithdraw = row.reviewStatus !== "withdrawn";
  let bytesRemoved = false;
  let audit = (detail: Record<string, unknown>) => recordOpsAudit({ ...entry, detail: { slug, mediaId: id, ...detail } }, deps.audit);

  // Bytes first, as the CLI withdraw does: the takedown's substance is the
  // object, and a re-run after a failure finishes both.
  let served: Awaited<ReturnType<PromoteDeps["sites"]["readServed"]>>;
  let step: "markWithdrawn" | "readServed" = "markWithdrawn";
  try {
    await deps.bytes.remove({ tenantId: row.tenantId, mediaId: row.id });
    bytesRemoved = true;
    if (firstWithdraw) {
      await deps.tables.ownerMedia.markWithdrawn(slug, row.id, { withdrawnBy: gate.operator.displayName, at: now().toISOString() });
    }
    step = "readServed";
    served = await deps.promote.sites.readServed(slug);
  } catch (err) {
    if (!(firstWithdraw && bytesRemoved)) return seeOther(req, "/ops/uploads?photo=failed");
    const audited = await audit({ ...(step === "markWithdrawn" ? { bytesRemoved: true } : {}), [step]: "threw", error: thrownKind(err) });
    return seeOther(req, withAuditFlag("/ops/uploads?photo=failed", audited));
  }
  // Issue #257: Remove for good. The photo is off, so its hold and the
  // photo requests naming it close; the audit row below says how that went.
  if (firstWithdraw) {
    const takedown = await (deps.closeHold ?? closeRemovedHold)(slug, row.id, `operator:${gate.operator.id}`, now());
    if (takedown.released || takedown.requestsClosed > 0) {
      const plain = audit;
      audit = (detail) => plain({ ...detail, hold: takedown });
    }
  }
  // B4: finish the takedown in this request. The media route already refuses
  // a withdrawn row; the promote drops the frame off the served version and
  // writes the action_log row on the grant in force. With nothing served, the
  // withdrawal is the whole act.
  let result: WithdrawResult = "withdrawn_nothing_served";
  if (served !== null) {
    const wasOnPage = mediaIdsIn(served.pages).has(id);
    try {
      result = withdrawResultOf(id, await promoteOwnerPhotos(slug, deps.promote), wasOnPage);
    } catch (err) {
      // Bytes gone and, on a first withdraw, the row withdrawn: recorded, so
      // audited even though the promote threw. The banner says what happened.
      const path = `/ops/uploads?withdraw=${wasOnPage ? "promote_error" : "promote_error_off_site"}`;
      if (!firstWithdraw) return seeOther(req, path);
      return seeOther(req, withAuditFlag(path, await audit({ promote: "threw", error: thrownKind(err) })));
    }
  }
  if (!firstWithdraw) return seeOther(req, `/ops/uploads?withdraw=${result}`);
  return seeOther(req, withAuditFlag(`/ops/uploads?withdraw=${result}`, await audit({})));
}

/**
 * Issue #219: mint and email one photo link (`./photo-link-send.ts`). The
 * recipient is the claimed account's own address; this reads no `to` field.
 * The receipt (From, To, Reply-To, Subject, Message-ID) goes to the result page
 * in a signed, HttpOnly cookie, never the URL; the link goes nowhere but the
 * email. One ops_audit row names the operator, the tenant and the time on every
 * path where a link row was written.
 */
async function sendLink(
  req: NextRequest,
  slug: string,
  notARealOwner: boolean,
  gate: ResolvedOpsSession,
  deps: PhotoLinkSendDeps,
  cookieValue: string,
  audit: ((entry: OpsAuditEntry) => Promise<void>) | undefined,
): Promise<Response> {
  const origin = controlOrigin(undefined, process.env) ?? originOf(req);
  const entry = { operatorId: gate.operator.id, action: "photo.link_send", target: slug } as const;
  const at = () => (deps.now ?? (() => new Date()))().toISOString();
  let outcome: Awaited<ReturnType<typeof sendPhotoLink>>;
  try {
    outcome = await sendPhotoLink(slug, { origin, notARealOwner }, deps);
  } catch (err) {
    // A throw before or inside the mint: whether a row landed is unknown, so it
    // is audited as threw, and the operator is told to check and revoke.
    const audited = await recordOpsAudit({ ...entry, detail: { slug, at: at(), delivered: false, send: "threw", error: thrownKind(err) } }, audit);
    return seeOther(req, withAuditFlag(`/ops/uploads/link?slug=${slug}&result=failed`, audited));
  }
  if (outcome.kind === "refused") return seeOther(req, `/ops/uploads/link?slug=${slug}&result=${outcome.reason}`);
  if (outcome.kind === "not_sent") {
    const audited = await recordOpsAudit(
      { ...entry, detail: { slug, at: at(), delivered: false, error: outcome.error, expiresAt: outcome.expiresAt } },
      audit,
    );
    return seeOther(req, withAuditFlag(`/ops/uploads/link?slug=${slug}&result=not_sent`, audited));
  }
  const r = outcome.receipt;
  const audited = await recordOpsAudit(
    {
      ...entry,
      // Identifiers only: the recipient's domain, never the full address, and never the link.
      detail: {
        slug,
        at: r.sentAt,
        delivered: true,
        toDomain: r.to.slice(r.to.lastIndexOf("@") + 1),
        messageId: r.messageId,
        transport: r.transport,
        expiresAt: r.expiresAt,
        superseded: r.superseded,
        notARealOwner: r.notARealOwner,
      },
    },
    audit,
  );
  const res = seeOther(req, withAuditFlag(`/ops/uploads/link?slug=${slug}&result=sent`, audited));
  const sealed = sealReceipt(r, cookieValue);
  if (sealed) {
    res.cookies.set(RECEIPT_COOKIE, sealed, {
      httpOnly: true,
      sameSite: "strict",
      secure: originOf(req).startsWith("https:"),
      path: RECEIPT_COOKIE_PATH,
      maxAge: RECEIPT_MAX_AGE_SECONDS,
    });
  }
  return res;
}

/** Issue #219: every open link for the slug dies, as `photo-link --revoke`, with one ops_audit row. */
async function revokeLink(
  req: NextRequest,
  slug: string,
  gate: ResolvedOpsSession,
  deps: PhotoLinkSendDeps,
  audit: ((entry: OpsAuditEntry) => Promise<void>) | undefined,
): Promise<Response> {
  const at = (deps.now ?? (() => new Date()))().toISOString();
  let revoked: number;
  try {
    revoked = await revokePhotoLinks(slug, deps);
  } catch (err) {
    // Whether any row moved is unknown, so the attempt is recorded by class, never by message.
    const audited = await recordOpsAudit(
      { operatorId: gate.operator.id, action: "photo.link_revoke", target: slug, detail: { slug, at, revoke: "threw", error: thrownKind(err) } },
      audit,
    );
    return seeOther(req, withAuditFlag(`/ops/uploads/link?slug=${slug}&result=revoke_failed`, audited));
  }
  const audited = await recordOpsAudit({ operatorId: gate.operator.id, action: "photo.link_revoke", target: slug, detail: { slug, at, revoked } }, audit);
  return seeOther(req, withAuditFlag(`/ops/uploads/link?slug=${slug}&result=revoked&count=${Math.min(revoked, 99)}`, audited));
}

// ---------------------------------------------------------- outcome report

/**
 * What an approve or a withdraw actually did, carried on the redirect as
 * `?approve=<result>` or `?withdraw=<result>` and shown as a plain banner on
 * /ops/uploads (`src/app/control/ops/uploads/banners.ts`). Operator truth: a
 * recorded approval whose promote refused (no_email_sender in postgres mode
 * without a live sender, a QA fail, a stale swap, and so on) is reported as
 * exactly that, never as a photo on the site. Reporting only; the gate, CSRF,
 * the confirms and both ledgers are unchanged.
 */
export type ApproveResult =
  /** On the served site now, and the owner's photos-up email went (or had nothing left to say). */
  | "promoted"
  /** On the served site now, but the photos-up email failed; the rows stay unnotified for INV-2's alert. */
  | "promoted_unnotified"
  /** The promote ran, but the renderer has no place for this photo now. */
  | "not_placed"
  | `skipped_${SkippedPhoto["why"]}`
  | PromoteRefusal
  | "qa_failed"
  | "stale"
  /** The approval is saved, then the promote threw: nothing went up. The approval's ops_audit row is still written, with `promote: "threw"`. */
  | "promote_error"
  /** Nothing was approved. */
  | "not_found"
  | "refused_rejected"
  | "refused_withdrawn"
  | "refused_grant_revoked";

export type WithdrawResult =
  /** Off the served site now, and the owner was told. */
  | "removed"
  /** Off the served site now, but the email failed. */
  | "removed_unnotified"
  /** It was not on the served site, so the withdrawal is the whole act. */
  | "not_on_site"
  /** No site is served for the tenant, so the withdrawal is the whole act. */
  | "withdrawn_nothing_served"
  /** The promote ran, yet the served pages still draw it. */
  | "still_on_site"
  | PromoteRefusal
  | "qa_failed"
  | "stale"
  /** Bytes gone and row withdrawn, then the promote threw: the frame stays. The withdrawal's ops_audit row is still written, with `promote: "threw"`. */
  | "promote_error"
  /** As `promote_error`, for a photo the served pages did not draw: the site is unaffected. */
  | "promote_error_off_site"
  | "not_found";

/** Why `approvePhotos` moved nothing, from its report. */
export function notApprovedResultOf(report: ReviewReport): ApproveResult {
  const refused = report.refused[0];
  if (!refused) return "not_found";
  if (refused.why === "rejected") return "refused_rejected";
  if (refused.why === "withdrawn") return "refused_withdrawn";
  if (refused.why === "grant_revoked") return "refused_grant_revoked";
  // "approved" is a reject-only refusal; approve never produces it.
  return "not_found";
}

/**
 * The approve result for photo `id` from the promote's outcome. `onSite` is
 * whether the served pages draw `id` after the promote; it decides only the
 * promoted and unchanged cases, where the outcome alone cannot say whether
 * this photo (rather than another) is the one on the site.
 */
export function approveResultOf(id: string, outcome: PromoteOutcome, onSite: boolean): ApproveResult {
  switch (outcome.kind) {
    case "refused":
      return outcome.reason;
    case "qa_failed":
    case "stale":
      return outcome.kind;
    case "promoted":
    case "unchanged": {
      if (onSite) return outcome.notify.notified ? "promoted" : "promoted_unnotified";
      const skipped = outcome.skipped.find((s) => s.mediaId === id);
      return skipped ? `skipped_${skipped.why}` : "not_placed";
    }
  }
}

/** The withdraw result for photo `id`, given whether the served pages drew it before the promote. */
export function withdrawResultOf(id: string, outcome: PromoteOutcome, wasOnPage: boolean): WithdrawResult {
  if (!wasOnPage) return "not_on_site";
  switch (outcome.kind) {
    case "refused":
      return outcome.reason;
    case "qa_failed":
    case "stale":
      return outcome.kind;
    case "promoted":
      if (outcome.removed.includes(id)) return outcome.notify.notified ? "removed" : "removed_unnotified";
      return "still_on_site";
    case "unchanged":
      return "still_on_site";
  }
}

/**
 * Where on the site an approved photo went (issue #66, the read-only review of
 * 2026-11-15): half of the before and after pair, the hero, elsewhere on a
 * page, or `site` when the served pages could not be read and only the
 * outcome says it is up. Carried on the approve redirect as `placed=`, with the
 * photo's slot as `slot=` and the slots this promote put up as `added=`, so
 * the banner names what went on the site, or that nothing did, not just that
 * the row was approved.
 */
export type ApprovePlacement = "pair" | "hero" | "page" | "site";

const SLOT_ID = /^[a-z][a-z0-9_]{0,39}$/;

/** Where `id` is drawn in the served pages, or null when no page draws it. */
export function placementIn(pages: Record<string, string>, id: string): Exclude<ApprovePlacement, "site"> | null {
  const ref = `/_media/${id}/`;
  let found: Exclude<ApprovePlacement, "site"> | null = null;
  for (const html of Object.values(pages)) {
    for (let at = html.indexOf(ref); at >= 0; at = html.indexOf(ref, at + ref.length)) {
      const enclosed = (open: string, close: string) => {
        const start = html.lastIndexOf(open, at);
        return start >= 0 && html.indexOf(close, start) > at;
      };
      if (enclosed('<figure class="job filled', "</figure>")) return "pair";
      if (enclosed('<section class="hero', "</section>")) found = "hero";
      else found ??= "page";
    }
  }
  return found;
}

/**
 * Where the served pages draw `id` after an approve's promote, or null when
 * they do not. Read only for promoted and unchanged. A failed read falls back
 * to what the outcome itself says (an added id, or a placed one) as `site`,
 * and never fails the request: the approval and its promote have already
 * happened.
 */
async function servedPlacement(slug: string, id: string, outcome: PromoteOutcome, deps: PhotoWriteDeps): Promise<ApprovePlacement | null> {
  if (outcome.kind !== "promoted" && outcome.kind !== "unchanged") return null;
  const fallback = (outcome.kind === "promoted" ? outcome.added.includes(id) : outcome.placed.includes(id)) ? "site" : null;
  try {
    const served = await deps.promote.sites.readServed(slug);
    return served ? placementIn(served.pages, id) : fallback;
  } catch {
    return fallback;
  }
}

/**
 * The approve redirect's placement fields: `&slot=` (this photo's slot),
 * `&placed=` (where it went, or `none`), and for a promote that put photos up,
 * `&added=` (their slots). A row read that fails leaves a field out; the
 * banner then says less, never something untrue.
 */
async function approvePlacementQuery(
  slug: string,
  id: string,
  outcome: PromoteOutcome,
  placed: ApprovePlacement | null,
  deps: PhotoWriteDeps,
): Promise<string> {
  const slotOf = async (mediaId: string): Promise<string | null> => {
    try {
      const slot = (await deps.tables.ownerMedia.getById(slug, mediaId))?.slot ?? null;
      return slot !== null && SLOT_ID.test(slot) ? slot : null;
    } catch {
      return null;
    }
  };
  const params = new URLSearchParams();
  const slot = await slotOf(id);
  if (slot) params.set("slot", slot);
  params.set("placed", placed ?? "none");
  if (outcome.kind === "promoted" && outcome.added.length > 0) {
    const added = (await Promise.all(outcome.added.slice(0, 8).map(slotOf))).filter((x): x is string => x !== null);
    if (added.length > 0) params.set("added", added.join(","));
  }
  return `&${params.toString()}`;
}

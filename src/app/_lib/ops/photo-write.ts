import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import { NextResponse, type NextRequest } from "next/server";
import { selectDataBackend, type DataBackend } from "@/app/_lib/data-backend";
import type { OwnerBytesStore as ProviderOwnerBytesStore } from "@/lib/providers/storage/types";
import { approvePhotos, rejectPhotos, type ReviewReport } from "@/app/_lib/photos/review";
import { mediaIdsIn, promoteOwnerPhotos, type PromoteDeps, type PromoteOutcome, type PromoteRefusal, type SkippedPhoto } from "@/app/_lib/photos/promote";
import { mintPhotoLink, type TenantFacts } from "@/app/_lib/photos/link";
import { composeLinkEmail, transactionalPhotoEmailSender, watchedReplyTo, type PhotoEmailSender } from "@/app/_lib/photos/email";
import type { ReviewTables } from "@/app/_lib/photos/review-tables";
import type { PhotoTables } from "@/app/_lib/photos/tables";
import {
  accountAddress,
  ownerBytesFor,
  photoTablesFor,
  promoteDepsFor,
  reviewTablesFor,
  storeTenantFacts,
} from "@/app/_lib/photos/wiring";
import { refusalBody } from "@/app/_lib/preview-gate";
import { writeOpsAudit, type OpsAuditEntry, type ResolvedOpsSession } from "./accounts-db";
import { isSameOrigin, verifyOpsCsrf } from "./csrf";
import { OPS_SESSION_COOKIE } from "./gate";
import { originOf } from "./session-cookie";
import { afterResolve, recordOpsAudit, thrownKind, withAuditFlag } from "./write-audit";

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
 * then the B4 promote drops the frame). Mint reuses `mintPhotoLink` and the
 * link email, keeping the postgres-mode no_email_sender refusal so a real link
 * is never created without a sender.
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

export const PHOTO_WRITE_ACTIONS = ["approve", "reject", "withdraw", "mint"] as const;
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
  readonly linkMail: {
    readonly sender: PhotoEmailSender | null;
    readonly replyTo: string | null;
    readonly recipient: (slug: string) => Promise<string | null>;
  };
  readonly audit: (entry: OpsAuditEntry) => Promise<void>;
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
    linkMail: { sender: transactionalPhotoEmailSender(), replyTo: watchedReplyTo(), recipient: accountAddress },
    audit: (entry) => writeOpsAudit(entry),
  };
}

// ------------------------------------------------------------------ handler

export async function applyPhotoWrite(
  req: NextRequest,
  gate: ResolvedOpsSession,
  resolveDeps: () => PhotoWriteDeps = defaultPhotoWriteDeps,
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

  let deps: PhotoWriteDeps;
  try {
    deps = resolveDeps();
  } catch {
    // Review tables or the owner bytes store are not wired in this process:
    // nothing is claimed, nothing is written, nothing is audited.
    return seeOther(req, "/ops/uploads?photo=not_wired");
  }

  if (action === "mint") return mint(req, slug, gate, deps);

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
  const onSite = await isOnServedSite(slug, id, outcome, deps);
  const audited = await recordOpsAudit({ ...entry, detail: { slug, mediaId: id } }, deps.audit);
  return seeOther(req, withAuditFlag(`/ops/uploads?approve=${approveResultOf(id, outcome, onSite)}`, audited));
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
  const audit = (detail: Record<string, unknown>) => recordOpsAudit({ ...entry, detail: { slug, mediaId: id, ...detail } }, deps.audit);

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

async function mint(req: NextRequest, slug: string, gate: ResolvedOpsSession, deps: PhotoWriteDeps): Promise<Response> {
  // The postgres-mode no_email_sender refusal, kept UNCHANGED from the CLI:
  // against the database a link is only ever emailed, never printed, so the
  // sender, watched reply-to and account address are checked BEFORE any link row
  // is written. No sender means no link. (Files mode's outbox fake is a sender.)
  if (deps.backend === "postgres") {
    const undeliverable = await whyUndeliverable(slug, deps);
    if (undeliverable !== null) return seeOther(req, "/ops/uploads?mint=no_email_sender");
  }

  let outcome: Awaited<ReturnType<typeof mintPhotoLink>>;
  try {
    outcome = await mintPhotoLink(slug, {
      tables: deps.tables,
      tenant: deps.tenant,
      ...(deps.now ? { now: deps.now } : {}),
    });
  } catch {
    return seeOther(req, "/ops/uploads?mint=failed");
  }
  if (outcome.kind !== "minted") return seeOther(req, `/ops/uploads?mint=${outcome.kind}`);

  // The link is a secret and is never returned to the operator's screen: it is
  // emailed to the claimed account's own address (U2, U7). The operator sees
  // only that it was sent.
  //
  // The link row is recorded by now, so the delivery can no longer skip the
  // ops_audit row (condition 2): a throw while resolving the recipient or the
  // business name is caught and audited as `delivery: "threw"`, not propagated.
  const url = `${originOf(req)}/u/${outcome.token}`;
  let detail: Record<string, unknown>;
  let delivered = false;
  try {
    delivered = await deliverLinkEmail(slug, url, deps);
    detail = { slug, delivered };
  } catch (err) {
    detail = { slug, delivered: false, delivery: "threw", error: thrownKind(err) };
  }
  const audited = await recordOpsAudit({ operatorId: gate.operator.id, action: "photo.mint", target: slug, detail }, deps.audit);
  return seeOther(req, withAuditFlag(`/ops/uploads?mint=${delivered ? "sent" : "not_sent"}`, audited));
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
 * Whether the served pages draw `id` after an approve's promote. Read only
 * for promoted and unchanged. A failed read falls back to what the outcome
 * itself says (an added id, or a placed one), and never fails the request:
 * the approval and its promote have already happened.
 */
async function isOnServedSite(slug: string, id: string, outcome: PromoteOutcome, deps: PhotoWriteDeps): Promise<boolean> {
  if (outcome.kind !== "promoted" && outcome.kind !== "unchanged") return false;
  const fallback = outcome.kind === "promoted" ? outcome.added.includes(id) : outcome.placed.includes(id);
  try {
    const served = await deps.promote.sites.readServed(slug);
    return served ? mediaIdsIn(served.pages).has(id) : fallback;
  } catch {
    return fallback;
  }
}

// --------------------------------------------------------------- link email

/** Why the link email cannot be sent for this slug, or null when it can. Mirrors
 * the CLI's preflight so the database path never writes a link it cannot deliver. */
async function whyUndeliverable(slug: string, deps: PhotoWriteDeps): Promise<string | null> {
  const mail = deps.linkMail;
  if (!mail.sender) return "no live transactional sender carries the link email";
  if (!mail.replyTo) return "the watched reply-to is not set";
  if (!(await mail.recipient(slug))) return "the claimed account has no email address";
  return null;
}

async function deliverLinkEmail(slug: string, url: string, deps: PhotoWriteDeps): Promise<boolean> {
  const mail = deps.linkMail;
  if (!mail.sender || !mail.replyTo) return false;
  const recipient = await mail.recipient(slug);
  if (!recipient) return false;
  const business = (await deps.tenant.businessName(slug)) ?? slug;
  // SG1: never mail about a made-up sample (docs/03 INV-10, sprint kk).
  refuseSampleTenant(slug, "transactional_email");
  try {
    await mail.sender.send(composeLinkEmail({ to: recipient, replyTo: mail.replyTo, businessName: business, linkUrl: url }));
    return true;
  } catch {
    return false;
  }
}

import { NextResponse, type NextRequest } from "next/server";
import { selectDataBackend, type DataBackend } from "@/app/_lib/data-backend";
import type { OwnerBytesStore as ProviderOwnerBytesStore } from "@/lib/providers/storage/types";
import { approvePhotos, rejectPhotos } from "@/app/_lib/photos/review";
import { promoteOwnerPhotos, type PromoteDeps } from "@/app/_lib/photos/promote";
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
  let approved = false;
  try {
    const report = await approvePhotos(slug, [id], operator, {
      tables: deps.tables,
      review: deps.review,
      bytes: deps.bytes,
      ...(deps.now ? { now: deps.now } : {}),
    });
    approved = report.moved.length + report.already.length > 0;
    // Fire the ADR-0019 decision 6 re-dress and promote, UNCHANGED: full QA
    // gate, atomic swap, the action_log row on the site_photos grant, and the
    // no_email_sender refusal in postgres mode. A qa_failed or a no_email_sender
    // leaves the served site as it was; the approval stands and is audited.
    if (approved) await promoteOwnerPhotos(slug, deps.promote);
  } catch {
    return seeOther(req, "/ops/uploads?photo=failed");
  }
  if (approved) {
    await deps.audit({ operatorId: gate.operator.id, action: "photo.approve", target: `${slug}/${id}`, detail: { slug, mediaId: id } });
  }
  return seeOther(req, "/ops/uploads");
}

async function reject(req: NextRequest, slug: string, id: string, gate: ResolvedOpsSession, deps: PhotoWriteDeps): Promise<Response> {
  const operator = gate.operator.displayName;
  let rejected = false;
  try {
    const report = await rejectPhotos(slug, [id], operator, {
      tables: deps.tables,
      review: deps.review,
      bytes: deps.bytes,
      ...(deps.now ? { now: deps.now } : {}),
    });
    rejected = report.moved.length + report.already.length > 0;
  } catch {
    return seeOther(req, "/ops/uploads?photo=failed");
  }
  if (rejected) {
    await deps.audit({ operatorId: gate.operator.id, action: "photo.reject", target: `${slug}/${id}`, detail: { slug, mediaId: id } });
  }
  return seeOther(req, "/ops/uploads");
}

async function withdraw(req: NextRequest, slug: string, id: string, gate: ResolvedOpsSession, deps: PhotoWriteDeps): Promise<Response> {
  const now = deps.now ?? (() => new Date());
  let withdrew = false;
  try {
    const row = await deps.tables.ownerMedia.getById(slug, id);
    if (!row) return seeOther(req, "/ops/uploads");
    // Bytes first, as the CLI withdraw does: the takedown's substance is the
    // object, and a re-run after a failure finishes both.
    await deps.bytes.remove({ tenantId: row.tenantId, mediaId: row.id });
    if (row.reviewStatus !== "withdrawn") {
      await deps.tables.ownerMedia.markWithdrawn(slug, row.id, { withdrawnBy: gate.operator.displayName, at: now().toISOString() });
      withdrew = true;
    }
    // B4: finish the takedown in this request. The media route already refuses
    // a withdrawn row; the promote drops the frame off the served version and
    // writes the action_log row on the grant in force. With nothing served, the
    // withdrawal is the whole act.
    if ((await deps.promote.sites.readServed(slug)) !== null) {
      await promoteOwnerPhotos(slug, deps.promote);
    }
  } catch {
    return seeOther(req, "/ops/uploads?photo=failed");
  }
  if (withdrew) {
    await deps.audit({ operatorId: gate.operator.id, action: "photo.withdraw", target: `${slug}/${id}`, detail: { slug, mediaId: id } });
  }
  return seeOther(req, "/ops/uploads");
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
  const url = `${originOf(req)}/u/${outcome.token}`;
  const delivered = await deliverLinkEmail(slug, url, deps);
  await deps.audit({ operatorId: gate.operator.id, action: "photo.mint", target: slug, detail: { slug, delivered } });
  return seeOther(req, `/ops/uploads?mint=${delivered ? "sent" : "not_sent"}`);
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
  try {
    await mail.sender.send(composeLinkEmail({ to: recipient, replyTo: mail.replyTo, businessName: business, linkUrl: url }));
    return true;
  } catch {
    return false;
  }
}

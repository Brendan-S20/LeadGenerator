import { NextResponse, type NextRequest } from "next/server";
import type { TransactionalEmail } from "@/lib/providers/types";
import { transactionalEmailFromEnv } from "@/lib/providers/email";
import { previewLinkDeps, type PreviewLinkDeps } from "@/app/_lib/media/preview-link-cli";
import { watchedReplyTo } from "@/app/_lib/photos/email";
import { PreviewSlug } from "@/app/_lib/preview-token";
import { refuseSampleTenant } from "@/app/_lib/samples/refuse";
import type { StoredIntake } from "@/app/_lib/intake/store";
import type { ResolvedOpsSession } from "./accounts-db";
import { opsCsrfToken, isSameOrigin, verifyOpsCsrf } from "./csrf";
import { OPS_SESSION_COOKIE } from "./gate";
import { originOf } from "./session-cookie";
import { recordOpsAudit, thrownKind, withAuditFlag } from "./write-audit";
import {
  createProspectFromIntake,
  defaultIntakeProspectDeps,
  mintOpsPreviewLink,
  setProspectPack,
  type IntakeProspectDeps,
} from "./intake-prospect";
import { PREVIEW_LINK_EMAIL_APPROVED, previewLinkEmail } from "./preview-link-email";

/**
 * `POST /ops/intake/act` (issue #56): a /start request becomes a prospect, a
 * prospect gets a preview link, and the link goes to the requester, each from
 * the console and never from the CLI.
 *
 *   create_prospect     the request's typed facts become a preview tenant,
 *                       unconfirmed (`createProspectFromIntake`). A second
 *                       click finds the same business and makes nothing new.
 *   preview_link        mints the share link with the CLI's own recipe and
 *                       answers a page that shows it once, never cached and
 *                       never in a URL or a log line.
 *   send_preview_email  sends that link to the address on the matching /start
 *                       request, from the support inbox, only on this click.
 *                       Refused while `PREVIEW_LINK_EMAIL_APPROVED` is false.
 *   set_pack            records the industry pack on a prospect whose
 *                       `tenants.vertical` is null (issue #221). Only one of
 *                       our pack ids; a recorded vertical is never changed.
 *
 * The route's first statement is `requireWriteOperator()`; this checks the
 * origin and the per-session CSRF token before reading a field, and every
 * write lands one ops_audit row (ADR-0024) that names the slug and the request
 * id, never a link, a token or an address.
 */

export const INTAKE_WRITE_ACTIONS = ["create_prospect", "preview_link", "send_preview_email", "set_pack"] as const;
export type IntakeWriteAction = (typeof INTAKE_WRITE_ACTIONS)[number];

export interface IntakeWriteDeps {
  readonly prospect: IntakeProspectDeps;
  readonly link: PreviewLinkDeps;
  readonly sender: () => TransactionalEmail | null;
  readonly replyTo: () => string | null;
  readonly approved: boolean;
  /** The operator's session cookie on this request, which the CSRF token is checked against. */
  readonly cookie: (req: NextRequest) => string | null;
}

export function defaultIntakeWriteDeps(): IntakeWriteDeps {
  return {
    prospect: defaultIntakeProspectDeps(),
    link: previewLinkDeps,
    sender: () => transactionalEmailFromEnv(process.env),
    replyTo: () => watchedReplyTo(process.env),
    approved: PREVIEW_LINK_EMAIL_APPROVED,
    cookie: (req) => req.cookies.get(OPS_SESSION_COOKIE)?.value ?? null,
  };
}

export function intakeWriteRefusal(): Response {
  return new Response("Intake action refused.", { status: 400 });
}

const INTAKE_ID = /^[A-Za-z0-9._-]{1,200}$/;

function isAction(value: string): value is IntakeWriteAction {
  return (INTAKE_WRITE_ACTIONS as readonly string[]).includes(value);
}

function seeOther(req: NextRequest, path: string): Response {
  const res = NextResponse.redirect(new URL(path, originOf(req)), 303);
  res.headers.set("cache-control", "no-store, private");
  res.headers.set("x-robots-tag", "noindex, nofollow");
  return res;
}

export async function applyIntakeWrite(req: NextRequest, gate: ResolvedOpsSession, deps: IntakeWriteDeps = defaultIntakeWriteDeps()): Promise<Response> {
  if (!isSameOrigin(req)) return intakeWriteRefusal();
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return intakeWriteRefusal();
  }
  const cookie = deps.cookie(req);
  if (!cookie || !verifyOpsCsrf(cookie, form.get("csrf"))) return intakeWriteRefusal();
  const action = String(form.get("action") ?? "");
  if (!isAction(action)) return intakeWriteRefusal();

  if (action === "create_prospect") {
    const intakeId = String(form.get("request") ?? "");
    if (!INTAKE_ID.test(intakeId)) return intakeWriteRefusal();
    const outcome = await createProspectFromIntake(intakeId, deps.prospect);
    if (outcome.kind === "refused") return seeOther(req, `/ops/intake?create=${outcome.reason}`);
    const audited =
      outcome.kind === "created"
        ? await recordOpsAudit({ operatorId: gate.operator.id, action: "intake.create_prospect", target: outcome.slug, detail: { request: intakeId, pack: outcome.pack } })
        : outcome.packRecorded
          ? await recordOpsAudit({ operatorId: gate.operator.id, action: "prospect.set_pack", target: outcome.slug, detail: { pack: outcome.pack, from: null, via: "create_prospect", request: intakeId } })
          : true;
    return seeOther(req, withAuditFlag(`/ops/prospects/${outcome.slug}?intake=${outcome.kind}`, audited));
  }

  const slug = String(form.get("slug") ?? "");
  if (!PreviewSlug.safeParse(slug).success) return intakeWriteRefusal();

  if (action === "set_pack") {
    const set = await setProspectPack(slug, String(form.get("pack") ?? ""), deps.prospect);
    if (set.kind === "refused") return seeOther(req, `/ops/prospects/${slug}?pack=${set.reason}`);
    const audited = await recordOpsAudit({ operatorId: gate.operator.id, action: "prospect.set_pack", target: slug, detail: { pack: set.pack, from: null, via: "ops" } });
    return seeOther(req, withAuditFlag(`/ops/prospects/${slug}?pack=set`, audited));
  }

  if (action === "preview_link") {
    const minted = await mintOpsPreviewLink(slug, deps.link);
    if (minted.kind === "refused") return seeOther(req, `/ops/prospects/${slug}?link=${minted.reason}`);
    const audited = await recordOpsAudit({ operatorId: gate.operator.id, action: "intake.preview_link", target: slug, detail: { slug } });
    return linkPage(slug, minted.url, opsCsrfToken(cookie), deps.approved, audited);
  }

  // send_preview_email
  if (!deps.approved) return seeOther(req, `/ops/prospects/${slug}?preview_email=unapproved`);
  const request = await matchingRequest(slug, deps.prospect);
  if (!request) return seeOther(req, `/ops/prospects/${slug}?preview_email=no_request`);
  const sender = deps.sender();
  const replyTo = deps.replyTo();
  if (!sender || !replyTo) return seeOther(req, `/ops/prospects/${slug}?preview_email=no_sender`);
  const minted = await mintOpsPreviewLink(slug, deps.link);
  if (minted.kind === "refused") return seeOther(req, `/ops/prospects/${slug}?link=${minted.reason}`);
  // SG1: no email about a made-up sample, ever (docs/03 INV-10).
  refuseSampleTenant(slug, "transactional_email");
  const { subject, text } = previewLinkEmail({ ownerName: request.ownerName, businessName: request.businessName, link: minted.url });
  try {
    await sender.send({ to: request.email, replyTo, template: "preview_link", data: { businessName: request.businessName, siteUrl: minted.url, subject, text } });
  } catch (err) {
    console.error(`[ops] preview link email not sent for a prospect: ${thrownKind(err)}`);
    return seeOther(req, `/ops/prospects/${slug}?preview_email=failed`);
  }
  const audited = await recordOpsAudit({ operatorId: gate.operator.id, action: "intake.send_preview_email", target: slug, detail: { request: request.id } });
  return seeOther(req, withAuditFlag(`/ops/prospects/${slug}?preview_email=sent`, audited));
}

/** The /start request this prospect was made from: the same name and phone. */
async function matchingRequest(slug: string, deps: IntakeProspectDeps): Promise<StoredIntake | null> {
  const record = await deps.load(slug);
  if (!record) return null;
  const digits = (v: string | undefined) => (v ?? "").replace(/\D/g, "").replace(/^1(\d{10})$/, "$1");
  const rows = await deps.reader.listForOps();
  return rows.find((r) => !r.error && r.businessName === record.facts.displayName && digits(r.phone) === digits(record.facts.phone)) ?? null;
}

const escapeHtml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * The one place the link is shown: this response, never cached, never
 * referred. Reload and it is gone; make another and the first still works for
 * its 30 days.
 */
function linkPage(slug: string, url: string, csrf: string | null, approved: boolean, audited: boolean): Response {
  const send =
    approved && csrf
      ? `<form action="/ops/intake/act" method="post"><input type="hidden" name="action" value="send_preview_email"><input type="hidden" name="slug" value="${escapeHtml(slug)}"><input type="hidden" name="csrf" value="${escapeHtml(csrf)}"><button type="submit">Email it to the owner</button></form>`
      : `<p class="note">Emailing the link from here waits on the compliance officer's and Brendan's approval of the email's words. Until then, copy it and send it from the support inbox yourself.</p>`;
  const auditNote = audited ? "" : `<p class="note warn">The ops_audit row for this link did not land.</p>`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Preview link | ops</title><style>
body{margin:0;font:16px/1.5 system-ui,sans-serif;color:#1a1f1c;background:#f7f6f2}
main{max-width:720px;margin:0 auto;padding:32px 16px}
h1{font-size:24px;margin:0 0 8px}
.slug{font-family:ui-monospace,Menlo,monospace}
input.link{width:100%;box-sizing:border-box;font:14px ui-monospace,Menlo,monospace;padding:12px;border:2px solid #1a1f1c;border-radius:8px;background:#fff}
.note{color:#4a524d;margin:12px 0}
.warn{color:#9b1c1c;font-weight:700}
button{min-height:44px;padding:0 16px;border:2px solid #1a1f1c;border-radius:8px;background:#1a1f1c;color:#fff;font:inherit;font-weight:800;cursor:pointer}
form{margin:16px 0}
</style></head><body><main>
<p><a href="/ops/prospects/${escapeHtml(slug)}">Back to the prospect</a></p>
<h1>Preview link for <span class="slug">${escapeHtml(slug)}</span></h1>
<p class="note">Shown once. It is not saved anywhere and this page is not cached. It works for 30 days. Anyone with it can see the preview.</p>
<label for="link" class="note">Copy the link</label>
<input id="link" class="link" readonly value="${escapeHtml(url)}" onfocus="this.select()">
${send}
${auditNote}
</main></body></html>`;
  return new Response(html, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex" },
  });
}

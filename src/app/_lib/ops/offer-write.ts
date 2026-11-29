import { NextResponse, type NextRequest } from "next/server";
import { refusalBody } from "@/app/_lib/preview-gate";
import { siteOfferStore } from "@/app/_lib/site-offers/store";
import { isTakedownReason, OFFER_TAKEDOWN_AUDIT, TAKEDOWN_NOTE_MAX, takenDownOfferOf } from "@/app/_lib/site-offers/takedown";
import type { SiteOffersTable } from "@/lib/providers/db";
import type { OpsAuditEntry, ResolvedOpsSession } from "./accounts-db";
import { isSameOrigin, verifyOpsCsrf } from "./csrf";
import { OPS_SESSION_COOKIE } from "./gate";
import { originOf } from "./session-cookie";
import { recordOpsAudit, thrownKind, withAuditFlag } from "./write-audit";

/**
 * `POST /ops/offers/act`, the offer takedown console write (issue #211, Terms
 * §5: "We may refuse an offer or take it down"). Reached only from
 * `src/app/control/ops/offers/act/route.ts`, whose first statement is
 * `requireWriteOperator()`; a read-only session is refused there with a 404.
 *
 * One verb, `takedown`. It deletes ONE tenant's `site_offers` row, the slug in
 * the form, so the site stops showing the offer on its next render (the serve
 * path reads the row per request). It is a takedown on the customer's own live
 * site, so it takes the TYPED-SLUG confirm, a reason code from the fixed list,
 * and, for "other", a note. The form also carries the offer's `updatedAt`: if
 * the owner saved a different offer since the operator read the page, nothing
 * is removed and the operator is sent back to look again, so ops never takes
 * down an offer it has not seen.
 *
 * CSRF (origin plus the per-session token). One `ops_audit` row per removal,
 * through `recordOpsAudit`: the operator (operator_id), the time (at), the
 * tenant (target), and in detail the offer as it stood, the reason and the
 * note. The owner is never emailed, texted or contacted; /account shows the
 * takedown on screen (`offerTakedownNotice`).
 */

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const MAX_BODY_BYTES = 4096;
const BACK = "/ops/businesses/offers";

/** What the redirect reports, as `?takedown=<result>`. */
export type OfferTakedownResult = "done" | "confirm_mismatch" | "need_reason" | "need_note" | "none" | "changed" | "failed";

export function offerWriteRefusal(): NextResponse {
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

export interface OfferWriteDeps {
  readonly store: SiteOffersTable;
  /** Test seam for the ops_audit writer; unset, `recordOpsAudit` uses its own default. */
  readonly audit?: (entry: OpsAuditEntry) => Promise<void>;
}

export function defaultOfferWriteDeps(): OfferWriteDeps {
  return { store: siteOfferStore() };
}

export async function applyOfferWrite(
  req: NextRequest,
  gate: ResolvedOpsSession,
  resolveDeps: () => OfferWriteDeps = defaultOfferWriteDeps,
): Promise<Response> {
  if (!isSameOrigin(req)) return offerWriteRefusal();
  const cookieValue = req.cookies.get(OPS_SESSION_COOKIE)?.value ?? "";
  const body = await readForm(req);
  if (body === null) return offerWriteRefusal();
  if (!verifyOpsCsrf(cookieValue, body.get("csrf"))) return offerWriteRefusal();

  const action = body.get("action") ?? "";
  const slug = body.get("slug") ?? "";
  if (action !== "takedown" || !SLUG.test(slug)) return offerWriteRefusal();
  const back = (result: OfferTakedownResult, audited = true) => seeOther(req, `${withAuditFlag(`${BACK}?takedown=${result}&slug=${slug}`, audited)}#offers`);

  if (body.get("typedSlug") !== slug) return back("confirm_mismatch");
  const reason = body.get("reason") ?? "";
  if (!isTakedownReason(reason)) return back("need_reason");
  const note = (body.get("note") ?? "").trim();
  if (note.length > TAKEDOWN_NOTE_MAX || /[\0\r\n]/.test(note)) return back("need_note");
  if (reason === "other" && note.length === 0) return back("need_note");
  const seen = body.get("offerUpdatedAt") ?? "";

  let deps: OfferWriteDeps;
  try {
    deps = resolveDeps();
  } catch {
    return back("failed");
  }

  let current;
  try {
    current = await deps.store.get(slug);
  } catch {
    return back("failed");
  }
  if (current === null) return back("none");
  // The owner saved a different offer since this page was read: take nothing down.
  if (current.updatedAt !== seen) return back("changed");

  const entry = {
    operatorId: gate.operator.id,
    action: OFFER_TAKEDOWN_AUDIT,
    target: slug,
  } as const;
  const detail = { slug, offer: takenDownOfferOf(current), reason, note: note || null };

  let removed: boolean;
  try {
    removed = await deps.store.remove(slug);
  } catch (err) {
    // The delete may have landed before the throw: audited either way, the throw named by class only.
    const audited = await recordOpsAudit({ ...entry, detail: { ...detail, removed: "threw", error: thrownKind(err) } }, deps.audit);
    return back("failed", audited);
  }
  if (!removed) return back("none");
  const audited = await recordOpsAudit({ ...entry, detail: { ...detail, removed: true } }, deps.audit);
  return back("done", audited);
}

import { NextResponse, type NextRequest } from "next/server";
import { refusalBody } from "@/app/_lib/preview-gate";
import { siteOfferStore } from "@/app/_lib/site-offers/store";
import { isTakedownReason, OFFER_TAKEDOWN_AUDIT, OFFER_TAKEDOWN_FAILED_AUDIT, TAKEDOWN_NOTE_MAX, takenDownOfferOf } from "@/app/_lib/site-offers/takedown";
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
 * The delete itself is conditional on that same `updatedAt`, so a save landing
 * between the read and the delete is never removed (`changed`).
 *
 * CSRF (origin plus the per-session token). One `ops_audit` row per confirmed
 * removal, `site_offer.takedown`, through `recordOpsAudit`: the operator
 * (operator_id), the time (at), the tenant (target), and in detail the offer
 * as it stood, the reason and the note. A delete that throws is re-read: only
 * when that exact save is confirmed gone is it logged as a takedown. Otherwise
 * the attempt is logged as `site_offer.takedown_failed`, which the owner's
 * notice never reads, so /account never says an offer came down that did not. The owner is never emailed, texted or contacted; /account shows the
 * takedown on screen (`offerTakedownNotice`).
 */

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const MAX_BODY_BYTES = 4096;
const BACK = "/ops/businesses/offers";

/** What the redirect reports, as `?takedown=<result>`. */
export type OfferTakedownResult = "done" | "confirm_mismatch" | "need_reason" | "need_note" | "none" | "changed" | "failed" | "unknown";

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
  };
  const detail = { slug, offer: takenDownOfferOf(current), reason, note: note || null };

  let removed: boolean;
  try {
    // Only the save the operator saw: a newer one saved since the read stays.
    removed = await deps.store.remove(slug, current.updatedAt);
  } catch (err) {
    return afterThrow(deps, entry, detail, current.updatedAt, thrownKind(err), back);
  }
  if (!removed) {
    // Gone already (the owner took it down) or replaced by a newer save since the read.
    let after;
    try {
      after = await deps.store.get(slug);
    } catch {
      return back("changed");
    }
    return back(after === null ? "none" : "changed");
  }
  const audited = await recordOpsAudit({ ...entry, detail: { ...detail, removed: true } }, deps.audit);
  return back("done", audited);
}

/**
 * The delete threw, and may or may not have landed. Read the row again: only
 * when the save the operator saw is confirmed gone is it a takedown. Still
 * there, replaced, or unreadable: the attempt is logged as a failed one, which
 * the owner's notice never counts.
 */
async function afterThrow(
  deps: OfferWriteDeps,
  entry: { readonly operatorId: string; readonly target: string },
  detail: Readonly<Record<string, unknown>>,
  seenUpdatedAt: string,
  error: string,
  back: (result: OfferTakedownResult, audited?: boolean) => Response,
): Promise<Response> {
  let after;
  try {
    after = await deps.store.get(entry.target);
  } catch (err) {
    const audited = await recordOpsAudit(
      { ...entry, action: OFFER_TAKEDOWN_FAILED_AUDIT, detail: { ...detail, removed: "unknown", error, recheck: thrownKind(err) } },
      deps.audit,
    );
    return back("unknown", audited);
  }
  if (after === null) {
    const audited = await recordOpsAudit(
      { ...entry, action: OFFER_TAKEDOWN_AUDIT, detail: { ...detail, removed: true, error, confirmedOnRecheck: true } },
      deps.audit,
    );
    return back("done", audited);
  }
  const replaced = after.updatedAt !== seenUpdatedAt;
  const audited = await recordOpsAudit(
    { ...entry, action: OFFER_TAKEDOWN_FAILED_AUDIT, detail: { ...detail, removed: false, error, replaced } },
    deps.audit,
  );
  return back(replaced ? "changed" : "failed", audited);
}

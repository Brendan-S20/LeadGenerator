import { NextResponse, type NextRequest } from "next/server";
import { storeDb } from "@/app/_lib/data-backend";
import { approveStockPhotos, rejectStockPhotos, type ReviewResult } from "@/app/_lib/media/stock-store";
import { stockTablesFrom, type StockTables } from "@/app/_lib/media/stock-tables";
import { isStockWithdrawReason, noticeSettled, outcomeLabel, redressSettled, takedownStockPhoto, type StockWithdrawReason } from "@/app/_lib/media/stock-takedown";
import { takedownWiring, type TakedownWiring } from "@/app/_lib/media/stock-takedown-wiring";
import type { StockBytesHygiene } from "@/lib/providers/storage/types";
import { refusalBody } from "@/app/_lib/preview-gate";
import { closeRemovedHold } from "./takedown-holds";
import type { ResolvedOpsSession } from "./accounts-db";
import { isSameOrigin, verifyOpsCsrf } from "./csrf";
import { OPS_SESSION_COOKIE } from "./gate";
import { originOf } from "./session-cookie";
import { recordOpsAudit, withAuditFlag } from "./write-audit";

/**
 * The stock library's console write, the first console write control (ADR-0022
 * decision 6a, INV-28 clause 5 amendment). Reached only from
 * `src/app/control/ops/stock/act/route.ts`, whose first statement is
 * `requireWriteOperator()`; this function receives the resolved, live,
 * write-capable operator (`gate`) and never re-derives capability. A read-only
 * session is refused at the route before it reaches here, mutation-proven in
 * `act/route.test.ts`.
 *
 * It reuses the exact review logic the CLI calls (`approveStockPhotos`,
 * `rejectStockPhotos`, `withdrawStockPhotos`) rather than forking it, so a
 * console approval and a CLI approval are the same status move and the same
 * bound-3 attestation on the row; approve affirms the attestation with the
 * `attest` checkbox, reject and withdraw carry the destructive confirm step. On
 * a completed write it records one `ops_audit` row naming the operator, in
 * addition to the review write the store already makes (INV-1 needs no
 * consent_grant_id: a stock approval is operator-attested, not an action on a
 * customer's behalf).
 *
 * WITHDRAW IS THE INV-29 P3 TAKEDOWN (sprint jj; docs/03 INV-29, "Ruling
 * 2026-09-28 (sprint jj)", SR1 to SR7). The confirm form carries a required
 * reason, one of the three codes and nothing else (SR1); a withdraw POST
 * without one bounces back to the confirm page and writes nothing. With one,
 * this calls `takedownStockPhoto` (`src/app/_lib/media/stock-takedown.ts`),
 * the same function `npm run stock -- withdraw` calls: it withdraws the
 * library row and every tenant copy, re-dresses every served site that drew
 * the photo in the same request (removal only, bound 8), and sends each
 * claimed customer's notice. The takedown writes the act's ONE ops_audit row
 * itself (`stock.withdraw`: reason, each tenant's outcome and notice, and the
 * step that threw if one did), through the `audit` writer this handler hands
 * it, which is `recordOpsAudit` for this operator. So this handler writes no
 * `stock.withdraw` row of its own. The redirect carries the outcome counts
 * (`takedown=done|attention`) and `audit=failed` when the row did not land.
 *
 * EVERY RECORDED WRITE IS AUDITED (condition 2, sprint 2026-09-27-ff). A
 * withdraw's recorded write is the library row: once it has moved, the
 * takedown audits whatever happens after (ADR-0024 decision 1). approve and
 * reject are one status write each, the last step, so a throw there recorded
 * nothing. The audit write never throws (`recordOpsAudit`); a failure adds
 * `audit=failed` to the redirect.
 *
 * REJECT DELETES THE REJECTED BYTES (ADR-0021's hygiene track), after the
 * status write, through `rejectStockPhotos`. A delete that fails never undoes
 * the reject: the audit row's detail says `bytes: "kept"` with the error's
 * class and kind (ADR-0024 style, never its message), and the redirect carries
 * `bytes=kept&id=<id>` so /ops/stock shows it beside the outcome, with the
 * confirm link that retries. A reject of a row already rejected retries only
 * the delete and is audited as `stock.reject_bytes`.
 */

let installedRejectBytes: Pick<StockBytesHygiene, "removeRejected"> | null = null;
let installedTakedown: ((tables: StockTables) => TakedownWiring) | null = null;

/** Test hook: the takedown's wiring (served sites, owner tables, notice sender), or `null` for this backend's. Never called from app code. */
export function setStockTakedownWiringForTests(wiring: ((tables: StockTables) => TakedownWiring) | null): void {
  installedTakedown = wiring;
}

/** Test hook: the bytes store reject deletes through, or `null` for the live bucket. Never called from app code. */
export function setStockRejectBytesForTests(bytes: Pick<StockBytesHygiene, "removeRejected"> | null): void {
  installedRejectBytes = bytes;
}

/**
 * The live `stock-photos` bucket's delete, loaded and built on first use, never
 * at module load, so a build never needs the service-role configuration. A
 * store that cannot be built throws inside the call, which the reject reports
 * as bytes kept.
 */
function rejectBytes(): Pick<StockBytesHygiene, "removeRejected"> {
  if (installedRejectBytes) return installedRejectBytes;
  return {
    async removeRejected(args) {
      const { supabaseStockBytesStore } = await import("@/lib/providers/storage/supabase");
      return supabaseStockBytesStore().removeRejected(args);
    },
  };
}

/** The ops_audit detail and the redirect's query for what became of the bytes. */
function bytesAudit(result: ReviewResult): { detail: Record<string, string | number>; query: string } {
  if (!result.bytes) return { detail: {}, query: "" };
  if ("removed" in result.bytes) return { detail: { bytes: "removed", removed: result.bytes.removed }, query: "" };
  return { detail: { bytes: "kept", error: result.bytes.failed }, query: `?bytes=kept&id=${result.id}` };
}

export const STOCK_WRITE_ACTIONS = ["approve", "reject", "withdraw"] as const;
export type StockWriteAction = (typeof STOCK_WRITE_ACTIONS)[number];

const DESTRUCTIVE: ReadonlySet<StockWriteAction> = new Set(["reject", "withdraw"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_BODY_BYTES = 4096;

function isStockWriteAction(value: string): value is StockWriteAction {
  return (STOCK_WRITE_ACTIONS as readonly string[]).includes(value);
}

/** The standard ops refusal: a 404, never a 405 or a 401, per ADR-0008. */
export function stockWriteRefusal(): NextResponse {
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

/** The urlencoded form body, byte-capped, or null for anything else. The URL is
 * never read: only the request body carries the CSRF token and the fields. */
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

export async function applyStockWrite(req: NextRequest, gate: ResolvedOpsSession): Promise<Response> {
  // CSRF, both halves. Origin first, then the per-session token over the cookie
  // value on this request. SameSite=Lax already blocks the cookie cross-site;
  // these are defense in depth and the merge-gate requirement.
  if (!isSameOrigin(req)) return stockWriteRefusal();
  const cookieValue = req.cookies.get(OPS_SESSION_COOKIE)?.value ?? "";
  const body = await readForm(req);
  if (body === null) return stockWriteRefusal();
  if (!verifyOpsCsrf(cookieValue, body.get("csrf"))) return stockWriteRefusal();

  const action = body.get("action") ?? "";
  const id = body.get("id") ?? "";
  if (!isStockWriteAction(action) || !UUID.test(id)) return stockWriteRefusal();

  // Destructive actions carry an explicit confirm step (built as a confirm page);
  // a reject or withdraw POST without it bounces to that page and writes nothing.
  if (DESTRUCTIVE.has(action) && body.get("confirm") !== "1") {
    return seeOther(req, `/ops/stock/confirm?action=${action}&id=${id}`);
  }
  // Approve gates on the affirmed bound-3 attestation instead of a confirm page.
  if (action === "approve" && body.get("attest") !== "1") {
    return seeOther(req, "/ops/stock");
  }
  // SR1: a withdraw names exactly one of the three codes, or bounces back to
  // its confirm page having written nothing. The value is never echoed.
  if (action === "withdraw") {
    const reason = body.get("reason");
    if (!isStockWithdrawReason(reason)) return seeOther(req, `/ops/stock/confirm?action=withdraw&id=${id}&need=reason`);
    return applyStockTakedown(req, gate, id, reason);
  }

  const tables = stockTablesFrom(storeDb());
  const operator = gate.operator.displayName;
  const entry = { operatorId: gate.operator.id, action: `stock.${action}`, target: id } as const;
  let result: ReviewResult | undefined;
  let pack: string | null = null;
  try {
    const photo = await tables.stockPhotos.getById(id);
    pack = photo?.pack ?? null;
    if (action === "approve") {
      [result] = await approveStockPhotos([id], { operator, attest: true }, { tables });
    } else {
      [result] = await rejectStockPhotos([id], { operator }, { tables, bytes: rejectBytes() });
    }
  } catch {
    // A refused name, a store fault before any write: nothing is claimed,
    // nothing is audited.
    return seeOther(req, "/ops/stock");
  }

  // One ops_audit row per completed write, naming the operator, in addition to
  // the review write the store made. A no-op (wrong status, not found) records
  // nothing, so the audit trail carries only real state changes.
  if (result !== undefined && result.outcome === "done") {
    const bytes = bytesAudit(result);
    const audited = await recordOpsAudit({ ...entry, detail: { pack, ...bytes.detail } });
    return seeOther(req, withAuditFlag(`/ops/stock${bytes.query}`, audited));
  }
  // A reject of a row already rejected: nothing moved on the row, and only the
  // byte delete was retried. It deleted (or failed to delete) stored objects, so
  // it gets its own row naming the operator.
  if (result !== undefined && action === "reject" && result.bytes) {
    const bytes = bytesAudit(result);
    const audited = await recordOpsAudit({ ...entry, action: "stock.reject_bytes", detail: { pack, ...bytes.detail } });
    const query = bytes.query || "?bytes=removed";
    return seeOther(req, withAuditFlag(`/ops/stock${query}`, audited));
  }

  return seeOther(req, "/ops/stock");
}

/**
 * The console withdraw: `takedownStockPhoto` with this operator's audit
 * writer. A throw before the library row moved (a store fault) records
 * nothing and writes no row; a withdraw that found nothing to move (unknown
 * id, not approved) writes no row either. Every other outcome was audited by
 * the takedown, and the redirect reports it.
 */
async function applyStockTakedown(req: NextRequest, gate: ResolvedOpsSession, id: string, reason: StockWithdrawReason): Promise<Response> {
  const tables = stockTablesFrom(storeDb());
  const wiring = (installedTakedown ?? ((t: StockTables) => takedownWiring(t)))(tables);
  const operatorId = gate.operator.id;
  let report: Awaited<ReturnType<typeof takedownStockPhoto>>;
  try {
    report = await takedownStockPhoto(
      { stockPhotoId: id, operator: gate.operator.displayName, reason },
      {
        tables,
        redress: wiring.redress,
        tenantsUsing: wiring.tenantsUsing,
        audit: (e) => recordOpsAudit({ operatorId, action: e.action, target: e.target, detail: e.detail }),
      },
    );
  } catch {
    return seeOther(req, "/ops/stock");
  }
  if (report.kind !== "done") return seeOther(req, "/ops/stock");
  // Issue #257: Remove for good on a stock photo. Every tenant copy is now
  // withdrawn, so each copy's hold and the photo requests naming it close.
  // The takedown's own audit row is already written; this adds one row only
  // when something closed, naming the operator.
  await closeStockHolds(id, operatorId, tables);
  const tenants = report.tenants ?? [];
  const attention =
    tenants.filter((t) => !redressSettled(outcomeLabel(t.outcome)) || (t.notice !== null && !noticeSettled(t.notice))).length + (report.threw ? 1 : 0);
  const outcome = attention > 0 ? "attention" : "done";
  return seeOther(req, withAuditFlag(`/ops/stock?takedown=${outcome}&sites=${tenants.length}&open=${attention}`, report.audited));
}

/** Issue #257: closes the holds and photo requests on every tenant copy of a withdrawn library photo. Never throws. */
async function closeStockHolds(stockPhotoId: string, operatorId: string, tables: StockTables): Promise<void> {
  try {
    const copies = await tables.stockMedia.listForOps({ stockPhotoId });
    const at = new Date();
    const closed: { slug: string; mediaId: string; released: boolean; requestsClosed: number }[] = [];
    for (const copy of copies) {
      const r = await closeRemovedHold(copy.slug, copy.mediaId, `operator:${operatorId}`, at);
      if (r.released || r.requestsClosed > 0) closed.push({ slug: copy.slug, mediaId: copy.mediaId, ...r });
    }
    if (closed.length > 0) {
      await recordOpsAudit({ operatorId, action: "takedown.photo_removed", target: stockPhotoId, detail: { stockPhotoId, closed } });
    }
  } catch {
    // The withdraw stands; an open hold stays in the Work queue for Restore or Decline.
  }
}

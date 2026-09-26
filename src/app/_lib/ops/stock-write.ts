import { NextResponse, type NextRequest } from "next/server";
import { storeDb } from "@/app/_lib/data-backend";
import {
  approveStockPhotos,
  rejectStockPhotos,
  withdrawStockPhotos,
  type ReviewResult,
} from "@/app/_lib/media/stock-store";
import { stockTablesFrom } from "@/app/_lib/media/stock-tables";
import { refusalBody } from "@/app/_lib/preview-gate";
import { writeOpsAudit, type ResolvedOpsSession } from "./accounts-db";
import { tenantsUsingStockPhotoForOps } from "./stock";
import { isSameOrigin, verifyOpsCsrf } from "./csrf";
import { OPS_SESSION_COOKIE } from "./gate";
import { originOf } from "./session-cookie";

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
 */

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

  const tables = stockTablesFrom(storeDb());
  const operator = gate.operator.displayName;
  let result: ReviewResult | undefined;
  let pack: string | null = null;
  try {
    const photo = await tables.stockPhotos.getById(id);
    pack = photo?.pack ?? null;
    if (action === "approve") {
      [result] = await approveStockPhotos([id], { operator, attest: true }, { tables });
    } else if (action === "reject") {
      [result] = await rejectStockPhotos([id], { operator }, { tables });
    } else {
      [result] = await withdrawStockPhotos([id], { operator }, {
        tables,
        tenantsUsing: (photoId) => tenantsUsingStockPhotoForOps(tables, photoId),
      });
    }
  } catch {
    // A refused name, a store fault: nothing is claimed, nothing is audited.
    return seeOther(req, "/ops/stock");
  }

  // One ops_audit row per completed write, naming the operator, in addition to
  // the review write the store made. A no-op (wrong status, not found) records
  // nothing, so the audit trail carries only real state changes.
  if (result !== undefined && result.outcome === "done") {
    await writeOpsAudit({
      operatorId: gate.operator.id,
      action: `stock.${action}`,
      target: id,
      detail: { pack },
    });
  }

  return seeOther(req, "/ops/stock");
}

import type { NextRequest } from "next/server";
import {
  cronAuthorized,
  defaultUnnotifiedAlertDeps,
  ownerLedgerStatusOf,
  runOwnerLedgerAlert,
  runTakedownOverdueAlert,
  runUnnotifiedAlert,
  statusOf,
  takedownOverdueStatusOf,
} from "@/app/_lib/ops/unnotified-alert";
import { runShopOwnerEmailAlert, shopEmailStatusOf } from "@/app/_lib/ops/shop-email-alert";
import { runShopRefundSummaryAlert, runShopRefusedOrderAlert, shopRefundSummaryStatusOf } from "@/app/_lib/ops/shop-refund-summary";
import { refusalBody } from "@/app/_lib/preview-gate";
import { withCronAlert } from "@/app/_lib/ops/error-alert";

/**
 * `GET /api/cron/unnotified`, the scheduled B3 check (INV-14 B3, INV-2; INV-8
 * amendment 2026-09-27c, O1 to O6). Vercel's cron calls it every 6 hours
 * (`vercel.json`) with `Authorization: Bearer ${CRON_SECRET}`.
 *
 * Not a console write: it acts for no operator, writes nothing, and never sets
 * `notified_at`. It reads the late `action_log` rows through the ops loader and
 * sends at most one internal `ops_alert` to `OPS_ALERT_TO`. It also runs GP5's
 * check (served versions whose owner-photo change has no action_log row 36
 * hours after it, `runOwnerLedgerAlert`), and issue #41's check (take-down
 * requests open past the 1 business day the prospect notice promises,
 * `runTakedownOverdueAlert`) and for paid shop orders whose owner email is
 * unsent (`runShopOwnerEmailAlert`), and for shop refunds noted with no order
 * (`runShopRefundSummaryAlert`), and for paid shop orders the database refused
 * (`runShopRefusedOrderAlert`); any check failing to reach the operator fails
 * the run. The FIRST thing it
 * does is check the bearer secret; CRON_SECRET unset refuses every call (fail
 * closed), with the same 404 every other gate answers, before any read.
 *
 * `/api/` is outside the middleware matcher (`src/middleware.ts`), so this
 * path is reached as itself on any host and is never rewritten into a tenant
 * or the control plane; the secret is its only gate. The body is counts and a
 * status word, never a slug, an id or an address.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function refused(): Response {
  return new Response(refusalBody(), {
    status: 404,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store, private",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}

export async function GET(req: NextRequest): Promise<Response> {
  // Issue #57: anything but a 200 (its 404 refusal aside) reaches ops, at most once an hour.
  return withCronAlert("/api/cron/unnotified", () => run(req));
}

async function run(req: NextRequest): Promise<Response> {
  const deps = defaultUnnotifiedAlertDeps();
  if (!cronAuthorized(req.headers.get("authorization"), deps.env)) return refused();
  const outcome = await runUnnotifiedAlert(deps);
  const ledger = await runOwnerLedgerAlert(deps);
  const takedowns = await runTakedownOverdueAlert(deps);
  const shopEmail = await runShopOwnerEmailAlert();
  const shopRefunds = await runShopRefundSummaryAlert();
  const shopRefused = await runShopRefusedOrderAlert();
  const body = {
    status: outcome.status,
    ...("count" in outcome ? { count: outcome.count } : {}),
    ownerLedger: { status: ledger.status, ...("count" in ledger ? { count: ledger.count } : {}) },
    takedowns: { status: takedowns.status, ...("count" in takedowns ? { count: takedowns.count } : {}) },
  };
  // Reported only when there is something to say.
  if (shopEmail.status !== "none_unsent") Object.assign(body, { shopOwnerEmail: { status: shopEmail.status, ...("count" in shopEmail ? { count: shopEmail.count } : {}) } });
  if (shopRefunds.status !== "none_unmatched") Object.assign(body, { shopUnmatchedRefunds: { status: shopRefunds.status, ...("count" in shopRefunds ? { count: shopRefunds.count, accounts: shopRefunds.accounts } : {}) } });
  if (shopRefused.status !== "none_unmatched") Object.assign(body, { shopRefusedOrders: { status: shopRefused.status, ...("count" in shopRefused ? { count: shopRefused.count, accounts: shopRefused.accounts } : {}) } });
  const status = Math.max(statusOf(outcome), ownerLedgerStatusOf(ledger), takedownOverdueStatusOf(takedowns), shopEmailStatusOf(shopEmail), shopRefundSummaryStatusOf(shopRefunds), shopRefundSummaryStatusOf(shopRefused));
  return Response.json(body, { status, headers: { "cache-control": "no-store, private" } });
}

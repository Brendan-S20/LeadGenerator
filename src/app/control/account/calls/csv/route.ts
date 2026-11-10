import { currentSession } from "@/app/_lib/accounts/current-session";
import { loadSubscription } from "@/app/_lib/billing/store";
import { loadProspect } from "@/app/_lib/sites/store";
import { ownerTimeZone } from "@/lib/geo/us-states";
import { callTrackingAllows } from "@/app/_lib/call-tracking/gate";
import { callLogCsv, filterCalls, parseCallFilter } from "@/app/_lib/call-tracking/log";
import { callTrackingStore } from "@/app/_lib/call-tracking/wiring";

/**
 * `GET /account/calls/csv?from=&to=&source=`: the signed-in owner's call log
 * as CSV, with the same filters as the page (issue #11). The slug comes from
 * the session alone. 404 with no session, for any plan but Command, while
 * CALL_TRACKING_LIVE is false, or when the store cannot list.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function notFound(): Response {
  return new Response("Not found", { status: 404, headers: { "cache-control": "no-store, private", "x-robots-tag": "noindex, nofollow" } });
}

export async function GET(req: Request): Promise<Response> {
  const session = await currentSession();
  if (!session) return notFound();
  if (!callTrackingAllows(await loadSubscription(session.slug))) return notFound();
  const q = new URL(req.url).searchParams;
  const filter = parseCallFilter({ from: q.get("from"), to: q.get("to"), source: q.get("source") });
  const timeZone = ownerTimeZone((await loadProspect(session.slug))?.facts.region);
  let rows;
  try {
    rows = filterCalls(await callTrackingStore().calls(session.slug), filter, timeZone);
  } catch {
    return notFound();
  }
  return new Response(callLogCsv(rows, timeZone), {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="calls-${session.slug}.csv"`,
      "cache-control": "no-store, private",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}

import { currentSession } from "@/app/_lib/accounts/current-session";
import { loadSubscription } from "@/app/_lib/billing/store";
import { ownerRequestsCsv, ownerRequestsVisible } from "@/app/_lib/leads/owner";

/**
 * `GET /account/requests/csv`: every quote request of the signed-in owner's
 * tenant, as CSV (INV-27, compliance ll2 condition 5). The slug comes from the
 * session alone. 404 with no session, while the list is not visible (the
 * switch off, LL2-S1, or an unpublished site), or when the store cannot list.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function notFound(): Response {
  return new Response("Not found", { status: 404, headers: { "cache-control": "no-store, private", "x-robots-tag": "noindex, nofollow" } });
}

export async function GET(): Promise<Response> {
  const session = await currentSession();
  if (!session) return notFound();
  if (!ownerRequestsVisible(await loadSubscription(session.slug))) return notFound();
  const csv = await ownerRequestsCsv(session.slug);
  if (csv === null) return notFound();
  return new Response(csv, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="requests-${session.slug}.csv"`,
      "cache-control": "no-store, private",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}

import { currentSession } from "@/app/_lib/accounts/current-session";
import { loadSubscription } from "@/app/_lib/billing/store";
import { ownerRequestsVisible } from "@/app/_lib/leads/owner";
import { ownerFileResponse } from "@/app/_lib/shop/custom-order-owner";
import { appCustomOrderFileStore } from "@/app/_lib/shop/custom-order-wiring";

/**
 * `GET /account/requests/file/<id>`: one artwork file from a custom order
 * request (issue #178), downloaded by the signed-in owner of its tenant. The
 * slug comes from the session alone, so another tenant's file id is a 404.
 * Under the same visibility as the request list itself.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await ctx.params;
  const session = await currentSession();
  return ownerFileResponse(session?.slug ?? null, id, {
    visible: async (slug) => ownerRequestsVisible(await loadSubscription(slug)),
    store: appCustomOrderFileStore(),
  });
}

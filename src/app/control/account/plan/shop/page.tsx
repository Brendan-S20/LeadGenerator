import { redirect } from "next/navigation";
import { isBillingError, type ShopAddonPreview } from "@/lib/providers/billing";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { loadSubscription } from "@/app/_lib/billing/store";
import { planChangeControlsFor } from "@/app/_lib/billing/plan-change";
import { shopAddonOffered } from "@/app/_lib/billing/plan-extras";
import { isSampleSlug } from "@/lib/pipeline/fixture-samples";
import { embeddedGate } from "@/app/_lib/billing/embedded/gate";
import { shopAddonAction } from "../../actions";
import { ShopAddonView } from "./view";

/** Issue #823: the account title and description, not the home page's. */
export { accountMetadata as generateMetadata } from "@/app/_lib/page-meta";

const to = (path: string) => redirect(path as Parameters<typeof redirect>[0]);

/**
 * /account/plan/shop?do=add|remove: the store add-on's confirm page (issue
 * #181), like /account/plan. It shows the provider's own preview before the
 * one button. Nothing is changed by opening it.
 */
export default async function ShopAddonPage({ searchParams }: { searchParams: Promise<{ do?: string; expired?: string }> }) {
  const q = await searchParams;
  const session = await currentSession();
  if (!session) return to("/account");
  if (embeddedGate(session.slug).open) return to("/account/billing");
  const on = q.do === "add";
  // Removing stays open with the shop off; adding needs the offer, SHOP_ENABLED included.
  if ((!on && q.do !== "remove") || isSampleSlug(session.slug) || (on && !shopAddonOffered(process.env))) return to("/account");

  const subscription = await loadSubscription(session.slug);
  const sessionId = subscription.state === "active" ? subscription.activeSessionId : null;
  const controls = sessionId ? planChangeControlsFor(sessionId) : null;
  let preview: ShopAddonPreview | null = null;
  let current = false;
  if (sessionId && controls) {
    try {
      preview = await controls.previewShopAddon({ sessionId, on });
      current = preview === null;
    } catch (err) {
      if (!isBillingError(err)) throw err;
    }
  }
  // Already as asked (Back, or a reload after the change): the account page shows where things stand.
  if (current) return to("/account?tab=plan#shop-addon");
  return <ShopAddonView preview={preview} action={shopAddonAction} expired={q.expired === "1"} />;
}

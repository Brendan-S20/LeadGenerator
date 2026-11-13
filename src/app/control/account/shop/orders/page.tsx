import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { loadProspect } from "@/app/_lib/sites/store";
import { shopEnabled } from "@/app/_lib/shop/flag";
import { orderMessage } from "@/app/_lib/shop/order-copy";
import { ownerOrdersView } from "@/app/_lib/shop/orders";
import { appOrderStore } from "@/app/_lib/shop/orders-wiring";
import { ownerTimeZone } from "@/lib/geo/us-states";
import { OrdersListView } from "../orders-view";

/**
 * /account/shop/orders: the owner's paid orders, newest first (issue #177).
 * A 404 while SHOP_ENABLED is off, before any read, and for a visitor who is
 * not signed in. The tenant is the session's; nothing here takes a slug.
 */

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Orders", robots: { index: false, follow: false } };

export default async function AccountOrdersPage({ searchParams }: { searchParams: Promise<{ order?: string }> }) {
  if (!shopEnabled()) notFound();
  const session = await currentSession();
  if (!session) notFound();
  const q = await searchParams;
  const [view, prospect] = await Promise.all([ownerOrdersView(session.slug, { store: appOrderStore() }), loadProspect(session.slug).catch(() => null)]);
  return <OrdersListView view={view} message={orderMessage(q.order)} timeZone={ownerTimeZone(prospect?.facts.region)} />;
}

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { loadProspect } from "@/app/_lib/sites/store";
import { shopEnabled } from "@/app/_lib/shop/flag";
import { orderMessage } from "@/app/_lib/shop/order-copy";
import { ownerOrderView } from "@/app/_lib/shop/orders";
import { appOrderStore } from "@/app/_lib/shop/orders-wiring";
import { ownerTimeZone } from "@/lib/geo/us-states";
import { markOrderAction } from "../../orders-actions";
import { OrderDetailView } from "../../orders-view";

/**
 * /account/shop/orders/<id>: one order, with the mark fulfilled or picked up
 * button (issue #177). An id from another tenant reads as not found.
 */

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Order", robots: { index: false, follow: false } };

export default async function AccountOrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ order?: string }> }) {
  if (!shopEnabled()) notFound();
  const session = await currentSession();
  if (!session) notFound();
  const [{ id }, q] = await Promise.all([params, searchParams]);
  const [view, prospect] = await Promise.all([ownerOrderView(session.slug, id, { store: appOrderStore() }), loadProspect(session.slug).catch(() => null)]);
  return <OrderDetailView view={view} markAction={markOrderAction} message={orderMessage(q.order)} timeZone={ownerTimeZone(prospect?.facts.region)} />;
}

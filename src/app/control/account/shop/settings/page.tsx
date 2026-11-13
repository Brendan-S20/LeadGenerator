import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { loadProspect } from "@/app/_lib/sites/store";
import { shopEnabled } from "@/app/_lib/shop/flag";
import { settingsMessage } from "@/app/_lib/shop/order-copy";
import { appSettingsStore } from "@/app/_lib/shop/orders-wiring";
import { ownerSettingsView } from "@/app/_lib/shop/settings";
import { appConnectStore } from "@/app/_lib/shop/wiring";
import { ownerTimeZone } from "@/lib/geo/us-states";
import { deliveryAction, taxChoiceAction } from "../orders-actions";
import { SettingsView } from "../orders-view";

/**
 * /account/shop/settings: the owner's tax choice, shipping rates and pickup
 * (issue #177). A 404 while SHOP_ENABLED is off, before any read, and for a
 * visitor who is not signed in.
 */

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Delivery and tax", robots: { index: false, follow: false } };

export default async function AccountShopSettingsPage({ searchParams }: { searchParams: Promise<{ settings?: string }> }) {
  if (!shopEnabled()) notFound();
  const session = await currentSession();
  if (!session) notFound();
  const q = await searchParams;
  const [view, prospect] = await Promise.all([ownerSettingsView(session.slug, { settings: appSettingsStore(), connect: appConnectStore() }), loadProspect(session.slug).catch(() => null)]);
  return <SettingsView view={view} taxAction={taxChoiceAction} deliveryAction={deliveryAction} message={settingsMessage(q.settings)} timeZone={ownerTimeZone(prospect?.facts.region)} />;
}
